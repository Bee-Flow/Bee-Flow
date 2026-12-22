/**
 * Unit tests for execHttpRequest — the declarative outbound HTTP/webhook
 * step. Covers: template interpolation (url/headers/body), the
 * reads-live/writes-simulated dry-run convention (mirrors
 * execIntegrationAction's sideEffect gate), the OPTIONAL `blockPrivateTargets`
 * security toggle (default true → routes through utils/ssrfGuard's
 * safeFetch; false → a bare fetch, a deliberate escape hatch, never the
 * default), and — BFSF-436 — that a response over the 1 MiB cap now FAILS
 * THE STEP with an actionable error instead of silently returning a
 * clipped, invalid-JSON body under `success`.
 *
 * Heavy deps are pre-mocked via the require cache (same approach as
 * execLoop.batchSize.test.js). utils/ssrfGuard is ALSO mocked here so tests
 * control exactly when a "private address" refusal happens without any
 * real DNS/network activity.
 *
 * Run: node --test core/automationRunner/execHttpRequest.test.js
 */
const test = require('node:test');
const assert = require('node:assert');

function mock(relPath, exports) {
    const resolved = require.resolve(relPath);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

mock('../../stores/automationStore', { getAutomation: async () => null, recordRunStep: async () => {}, updateRun: async () => false });
mock('../../stores/configStore', { getConfigFresh: async () => null });
mock('../../stores/notificationStore', {});
mock('../../db', { pool: {} });
mock('../aiAgent', { getProviderForModel: async () => null });
mock('../providers', { getAdapter: () => ({}) });
mock('../../automation/codeSandbox', { run: async () => ({}) });

// Captures every call so tests can assert on method/headers/body/signal
// without a real network call. Each test sets `safeFetchImpl` to control
// the response/rejection for that case.
const safeFetchCalls = [];
let safeFetchImpl = null;
class FakePrivateAddressError extends Error {
    constructor(host) { super('Refused: target resolves to a private/internal address.'); this.code = 'EPRIVATEADDRESS'; this.host = host; }
}
mock('../../utils/ssrfGuard', {
    safeFetch: async (url, opts) => {
        safeFetchCalls.push({ url, opts });
        return safeFetchImpl(url, opts);
    },
    isPrivateAddressError: (e) => e && e.code === 'EPRIVATEADDRESS',
});

// Feature C — credential injection is httpAuth's job; here it is mocked so
// these tests control the injected headers/mask values without a store.
// MASK_VALUES must stay the real Symbol.for key (global registry).
const authState = { impl: null, calls: [], evicted: [] };
mock('./httpAuth', {
    MASK_VALUES: Symbol.for('beeflow.automation.maskValues'),
    resolveHttpAuthHeaders: async (args, ctx) => { authState.calls.push({ args, ctx }); return authState.impl(args, ctx); },
    evictToken: (id) => { authState.evicted.push(id); },
});

const { execHttpRequest } = require('../automationRunner');
const { secretValuesFor, MASK_VALUES } = require('./engine');

function fakeResponse({ status = 200, headers = {}, body = '' }) {
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: new Map(Object.entries(headers)),
        text: async () => body,
    };
}

function baseState(overrides = {}) {
    return { trigger: { output: {} }, steps: {}, vars: {}, secrets: {}, loop: {}, _templateWarnings: [], ...overrides };
}

// Exercise the real retry budget and status policy together. The only API
// responses here come from safeFetchImpl above.
const policyStep = { id: 'api', type: 'http_request', url: 'https://api.example.test/items', acceptedStatuses: '200-299' };

function requestWithRetry(settings = {}) {
    const { makeStepDispatcher } = require('./stepDispatch');
    const { resolveRunPolicy } = require('./runPolicy');
    const engine = require('./engine');
    const deps = { engine, isCancelRequested: async () => false, automationStore: require('../../stores/automationStore') };
    const cancelSignal = new AbortController().signal;
    const runPolicy = resolveRunPolicy({ runPolicy: { retry: { max: 1 } } });
    const dispatch = makeStepDispatcher(deps, { run: { id: 'run' }, cancelSignal, runPolicy });
    safeFetchCalls.length = 0;
    return dispatch({ ...policyStep, ...settings }, { runId: 'run', runPolicy, cancelSignal }, baseState(), 'live');
}

function readGroup(joinMode = 'firstSuccess', overrides = {}) {
    const branches = ['left', 'right'].map(id => [{
        id, type: 'http_request', url: 'https://api.example.test/' + id, timeoutMs: 2000,
    }]);
    return requestWithRetry({ type: 'parallel', branches, joinMode, ...overrides });
}

test('the first accepted HTTP response stops its open sibling and leaves no pending retry', async () => {
    const started = Promise.withResolvers();
    let closed = false;
    safeFetchImpl = async (url, { signal }) => {
        if (url.endsWith('right')) {
            await started.promise;
            return fakeResponse({ body: 'first' });
        }
        started.resolve();
        return new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => {
                closed = true;
                reject(signal.reason);
            }, { once: true });
        });
    };
    const { output, skippedReason } = await readGroup();
    assert.equal(output.winner.branchIndex, 1);
    assert.equal(output.winner.output.body, 'first');
    assert.deepEqual(output.branches.map(b => b.status), ['skipped', 'success']);
    assert.equal(output.branches[0].skippedReason, 'parallel_answered');
    assert.equal(skippedReason, undefined, 'an early join is a complete result');
    assert.equal(closed, true, 'the losing request closed before downstream work began');
    assert.equal(safeFetchCalls.length, 2);
});

test('early joins default to 2xx, tolerate a failed read and fail when no branch qualifies', async () => {
    safeFetchImpl = async url => fakeResponse({ status: url.endsWith('left') ? 500 : 201 });
    const { output } = await readGroup();
    assert.equal(output.winner.branchIndex, 1);
    assert.deepEqual(output.branches.map(b => b.status), ['error', 'success']);
    safeFetchImpl = async () => fakeResponse({ status: 503 });
    await assert.rejects(readGroup(), /No parallel HTTP request/);
    assert.equal(safeFetchCalls.length, 2, 'one attempt per source even with run retries');
});

test('all joins start reads together, collect in branch order and leave siblings running on timeout', async () => {
    const both = Promise.withResolvers();
    let open = 0;
    safeFetchImpl = async url => {
        if (++open === 2) both.resolve();
        await both.promise;
        if (url.endsWith('left')) throw new DOMException('timeout', 'AbortError');
        return fakeResponse({ body: 'finished' });
    };
    const { output } = await readGroup('all');
    assert.deepEqual(output.branches.map(b => b.status), ['error', 'success']);
    assert.match(output.branches[0].error, /timed out/);
    assert.equal(output.branches[1].output.body, 'finished');
    assert.equal(safeFetchCalls.filter(c => c.url.endsWith('right')).length, 1);
});

test('status policy rejects 401 without a retry and allows explicit exceptions', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 401 });
    await assert.rejects(requestWithRetry(), e => e.errorClass === 'http_status' && e.finalAttempt === 1);
    assert.strictEqual(safeFetchCalls.length, 1);
    for (const acceptedStatuses of [undefined, 'all', '200-299, 401']) {
        const { output } = await requestWithRetry({ acceptedStatuses });
        assert.strictEqual(output.status, 401);
        assert.strictEqual(output.ok, false);
    }
});

test('retry temporary errors on reads, never repeat a write under a new policy', async () => {
    for (const method of ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE']) {
        safeFetchImpl = async () => fakeResponse({ status: 503 });
        await assert.rejects(requestWithRetry({ method }), /HTTP 503/);
        assert.strictEqual(safeFetchCalls.length, ['GET', 'HEAD'].includes(method) ? 2 : 1);
    }
    safeFetchImpl = async () => { throw new Error('fetch failed'); };
    await assert.rejects(requestWithRetry({ method: 'POST' }), /fetch failed/);
    assert.strictEqual(safeFetchCalls.length, 1);
});

test('429 waits for Retry-After, including HTTP dates, and does not retry past the allowed wait', async () => {
    const { retryAfterMs } = require('./httpStatus.mts');
    assert.strictEqual(retryAfterMs('Thu, 01 Jan 1970 00:01:00 GMT', 1000), 59000);
    safeFetchImpl = async () => safeFetchCalls.length === 1
        ? fakeResponse({ status: 429, headers: { 'retry-after': '1' } }) : fakeResponse({});
    const t0 = Date.now();
    const result = await requestWithRetry();
    assert.strictEqual(result.attempt, 2);
    assert.ok(Date.now() - t0 >= 950);
    safeFetchImpl = async () => fakeResponse({ status: 429, headers: { 'retry-after': '3600' } });
    await assert.rejects(requestWithRetry(), /429/);
    assert.strictEqual(safeFetchCalls.length, 1);
});

const page = data => fakeResponse({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
const nextUrl = { mode: 'nextUrl', itemsPath: 'records', nextPath: '@odata.nextLink' };

test('250 records on three pages survive a temporary error on the second page with no duplicates', async () => {
    const seen = [];
    authState.calls.length = 0;
    authState.impl = async () => ({ headers: { 'X-Api': 'fixture' }, maskValues: [] });
    safeFetchImpl = async (url, opts) => {
        assert.strictEqual(opts.headers['X-Api'], 'fixture');
        const n = Number(new URL(url).searchParams.get('page') || 1);
        seen.push(n);
        if (n === 2 && seen.length === 2) return fakeResponse({ status: 503 });
        return page({
            records: Array.from({ length: n === 3 ? 50 : 100 }, (_, i) => ({ id: (n - 1) * 100 + i })),
            ...(n < 3 ? { '@odata.nextLink': '?page=' + (n + 1) } : {}),
        });
    };
    const { output } = await requestWithRetry({ httpPagination: nextUrl, auth: { connectionId: 'c1' } });
    assert.deepStrictEqual(seen, [1, 2, 2, 3]);
    assert.strictEqual(authState.calls.length, 4);
    assert.deepStrictEqual([output.pageCount, output.itemCount, output.complete], [3, 250, true]);
    assert.deepStrictEqual(output.data.map(r => r.id), Array.from({ length: 250 }, (_, i) => i));
    assert.deepStrictEqual(JSON.parse(output.body), output.data);
});

test('cursor values are encoded once and numbered pages stop at the short page', async () => {
    const cursor = { mode: 'cursor', parameter: 'after', itemsPath: 'data.values', nextPath: 'next' };
    safeFetchImpl = async url => new URL(url).searchParams.has('after')
        ? page({ data: { values: [2] } }) : page({ data: { values: [1] }, next: 'a+b&extra=1' });
    assert.deepStrictEqual((await requestWithRetry({ httpPagination: cursor })).output.data, [1, 2]);
    const query = new URL(safeFetchCalls[1].url).searchParams;
    assert.deepStrictEqual([...query], [['after', 'a+b&extra=1']]);
    safeFetchImpl = async url => page(new URL(url).searchParams.get('offset') === '0' ? [1, 2] : [3]);
    const httpPagination = { mode: 'page', parameter: 'offset', start: 0, increment: 2, pageSize: 2 };
    assert.deepStrictEqual((await requestWithRetry({ httpPagination })).output.data, [1, 2, 3]);
    assert.deepStrictEqual(safeFetchCalls.map(c => new URL(c.url).searchParams.get('offset')), ['0', '2']);
});

test('a continuation or redirect cannot take headers to a new origin', async () => {
    for (const next of ['http://api.example.test/page', 'https://api.example.test:81/', '//different.test/']) {
        for (const response of [page({ records: [], '@odata.nextLink': next }), fakeResponse({ status: 302, headers: { location: next } })]) {
            safeFetchImpl = async () => response;
            await assert.rejects(requestWithRetry({ httpPagination: nextUrl }), /origin/);
            assert.strictEqual(safeFetchCalls.length, 1);
        }
    }
});

test('a repeated continuation, a cap and a missing list fail closed', async () => {
    safeFetchImpl = async () => page({ records: [1], '@odata.nextLink': '?after=2' });
    await assert.rejects(requestWithRetry({ httpPagination: nextUrl }), /repeated/);
    assert.strictEqual(safeFetchCalls.length, 2);
    await assert.rejects(requestWithRetry({ httpPagination: { ...nextUrl, maxPages: 1 } }), /incomplete/);
    assert.strictEqual(safeFetchCalls.length, 1);
    safeFetchImpl = async () => page({ wrong: [] });
    await assert.rejects(requestWithRetry({ httpPagination: nextUrl }), /not a list/);
    safeFetchImpl = async () => page({ records: Array(10001).fill(1) });
    await assert.rejects(requestWithRetry({ httpPagination: nextUrl }), /records/);
    safeFetchImpl = async () => page({ records: ['a'.repeat(540_000)], '@odata.nextLink': '?next=2' });
    await assert.rejects(requestWithRetry({ httpPagination: nextUrl }), /combined response/);
});

test('activation and execution reject invalid settings before sending requests', async () => {
    const { validateDefinition } = require('../../automation/validate');
    for (const settings of [
        { acceptedStatuses: '299-200' }, { acceptedStatuses: '200,not-a-code' },
        { method: 'POST', sendWaitCallback: true, acceptedStatuses: '200-299,409' },
        { httpPagination: { ...nextUrl, maxPages: 101 } }, { httpPagination: { mode: 'cursor' } },
        ...[{ method: 'POST' }, { parseResponse: 'never' }, { askOnce: true }, { blockPrivateTargets: false }]
            .map(extra => ({ ...extra, httpPagination: nextUrl })),
    ]) {
        const def = { trigger: { id: 'start', kind: 'manual' }, steps: [{ ...policyStep, ...settings }], edges: [{ from: 'start', to: 'api' }] };
        assert.ok(validateDefinition(def).errors.some(e => ['http_request.acceptedStatuses', 'http_request.httpPagination'].includes(e.code)));
        await assert.rejects(requestWithRetry(settings), e => e.errorClass === 'http_settings');
        assert.strictEqual(safeFetchCalls.length, 0);
    }
});

test('GET: happy path returns status/ok/headers/body', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"ok":true}' });
    const step = { id: 'h1', type: 'http_request', url: 'https://api.example.com/things' };
    const result = await execHttpRequest(step, {}, baseState(), 'live');
    assert.strictEqual(result.output.status, 200);
    assert.strictEqual(result.output.ok, true);
    assert.strictEqual(result.output.body, '{"ok":true}');
    assert.strictEqual(result.output.headers['content-type'], 'application/json');
    assert.strictEqual(result.output.truncated, false);
    assert.strictEqual(safeFetchCalls.length, 1, 'blockPrivateTargets defaults true — must go through safeFetch');
    assert.strictEqual(safeFetchCalls[0].opts.method, 'GET');
});

test('url, headers, and body are all template-interpolated against runState', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 201, body: 'created' });
    const step = {
        id: 'h1', type: 'http_request', method: 'POST',
        url: 'https://api.example.com/users/{{trigger.output.id}}',
        headers: { Authorization: 'Bearer {{trigger.output.token}}' },
        body: '{"name":"{{trigger.output.name}}"}',
    };
    const runState = baseState({ trigger: { output: { id: '42', token: 'tok_abc', name: 'Ada' } } });
    const result = await execHttpRequest(step, {}, runState, 'live');
    assert.strictEqual(result.output.status, 201);
    assert.strictEqual(safeFetchCalls[0].url, 'https://api.example.com/users/42');
    assert.strictEqual(safeFetchCalls[0].opts.headers.Authorization, 'Bearer tok_abc');
    assert.strictEqual(safeFetchCalls[0].opts.body, '{"name":"Ada"}');
});

test('a reusable API block keeps an id in one URL segment and rejects dangerous missing ids before fetching', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({});
    const step = { ...policyStep, method: 'DELETE', url: policyStep.url + '/{{trigger.output.id}}', encodeUrlValues: true };
    const call = (id, opts) => execHttpRequest({ ...step, ...opts }, {}, baseState({ trigger: { output: { id } } }), 'live');
    for (const id of [null, undefined, ' ', '', '.', '..']) await assert.rejects(call(id), /mapped URL value/);
    await assert.rejects(call('item', { encodeUrlValues: 'false' }), /whether to encode/);
    assert.strictEqual(safeFetchCalls.length, 0);
    await call('a/b?c=d #1');
    assert.strictEqual(safeFetchCalls[0].url, policyStep.url + '/a%2Fb%3Fc%3Dd%20%231');
    await call('a/b', { encodeUrlValues: undefined });
    assert.strictEqual(safeFetchCalls[1].url, policyStep.url + '/a/b');
});

test('dry-run: a write method (POST) is SYNTHESIZED — never actually dispatched', async () => {
    safeFetchCalls.length = 0;
    let called = false;
    safeFetchImpl = async () => { called = true; return fakeResponse({ status: 200 }); };
    const step = { id: 'h1', type: 'http_request', method: 'POST', url: 'https://api.example.com/orders', body: '{}' };
    const result = await execHttpRequest(step, {}, baseState(), 'dry_run');
    assert.strictEqual(called, false, 'a POST must never actually dispatch during dry-run');
    assert.strictEqual(result.dryRunSynthesised, true);
    assert.strictEqual(result.output._dryRun, true);
});

test('dry-run: GET/HEAD still execute LIVE — reads-live/writes-simulated, same convention as execIntegrationAction', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'real preview data' });
    const step = { id: 'h1', type: 'http_request', method: 'GET', url: 'https://api.example.com/things' };
    const result = await execHttpRequest(step, {}, baseState(), 'dry_run');
    assert.strictEqual(safeFetchCalls.length, 1, 'GET must actually dispatch even in dry-run, for a real preview');
    assert.strictEqual(result.output.body, 'real preview data');
});

test('BFSF-436: response body over the 1MB cap now FAILS THE STEP instead of returning a silently-clipped success', async () => {
    safeFetchCalls.length = 0;
    const big = 'x'.repeat(1024 * 1024 + 100);
    safeFetchImpl = async () => fakeResponse({ status: 200, body: big });
    const step = { id: 'h1', type: 'http_request', url: 'https://api.example.com/big' };
    await assert.rejects(
        () => execHttpRequest(step, {}, baseState(), 'live'),
        /http_request: response body exceeded the 1 MiB limit and was clipped mid-document/,
    );
});

// A real streamed Response that never ends, to prove the step reads through the
// bounded helper (BFSF-460) instead of buffering `await resp.text()`.
function endlessStream(headers = {}) {
    const state = { pulled: 0, cancelled: false };
    const body = new ReadableStream({
        pull(controller) { state.pulled++; controller.enqueue(new Uint8Array(1024).fill(97)); },
        cancel() { state.cancelled = true; },
    });
    return { state, resp: new Response(body, { headers }) };
}

test('BFSF-460: an endless response fails the step with the 1 MiB message and the stream is cancelled near 4 MiB', async () => {
    const s = endlessStream();
    safeFetchImpl = async () => s.resp;
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/endless' }, {}, baseState(), 'live'),
        /response body exceeded the 1 MiB limit/,
    );
    assert.ok(s.state.cancelled, 'stream cancelled');
    assert.ok(s.state.pulled * 1024 <= 4 * 1024 * 1024 + 64 * 1024, `pulled ${s.state.pulled} KiB`);
});

test('BFSF-460: an oversize Content-Length fails the step without reading the body', async () => {
    const s = endlessStream({ 'content-length': String(5 * 1024 * 1024) });
    safeFetchImpl = async () => s.resp;
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/declared' }, {}, baseState(), 'live'),
        /response body exceeded the 1 MiB limit/,
    );
    assert.ok(s.state.cancelled);
    assert.ok(s.state.pulled <= 1, `pulled ${s.state.pulled}`);
});

test('blockPrivateTargets default true: a private-address refusal from safeFetch surfaces a friendly, actionable error', async () => {
    safeFetchImpl = async () => { throw new FakePrivateAddressError('169.254.169.254'); };
    const step = { id: 'h1', type: 'http_request', url: 'http://169.254.169.254/latest/meta-data' };
    await assert.rejects(
        () => execHttpRequest(step, {}, baseState(), 'live'),
        /private\/internal address/i,
    );
});

test('blockPrivateTargets: false is an explicit opt-out — uses a bare fetch, NOT safeFetch, once the instance allows it', async () => {
    safeFetchCalls.length = 0;
    const originalFetch = global.fetch;
    let bareFetchCalled = false;
    global.fetch = async (_url, _opts) => { bareFetchCalled = true; return fakeResponse({ status: 200, body: 'internal ok' }); };
    process.env.AUTOMATION_ALLOW_PRIVATE_TARGETS = '1';
    try {
        const step = { id: 'h1', type: 'http_request', url: 'http://internal.local/health', blockPrivateTargets: false };
        const state = baseState();
        const result = await execHttpRequest(step, {}, state, 'live');
        assert.strictEqual(bareFetchCalled, true, 'blockPrivateTargets:false must bypass safeFetch entirely');
        assert.strictEqual(safeFetchCalls.length, 0, 'safeFetch (the guarded path) must NOT be invoked when the toggle is off');
        assert.strictEqual(result.output.body, 'internal ok');
        assert.deepStrictEqual(state._templateWarnings, [], 'no warning when the instance allows the opt-out');
    } finally {
        global.fetch = originalFetch;
        delete process.env.AUTOMATION_ALLOW_PRIVATE_TARGETS;
    }
});

test('blockPrivateTargets: false without the instance flag — still safeFetch, with a warning that names the flag', async () => {
    safeFetchCalls.length = 0;
    authState.calls.length = 0;
    const originalFetch = global.fetch;
    let bareFetchCalled = false;
    global.fetch = async () => { bareFetchCalled = true; return fakeResponse({ status: 200, body: 'internal ok' }); };
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'screened ok' });
    delete process.env.AUTOMATION_ALLOW_PRIVATE_TARGETS;
    try {
        const step = { id: 'h1', type: 'http_request', url: 'http://internal.local/health', blockPrivateTargets: false };
        const state = baseState();
        const result = await execHttpRequest(step, {}, state, 'live');
        assert.strictEqual(bareFetchCalled, false, 'the bare fetch is never reached without the flag');
        assert.strictEqual(safeFetchCalls.length, 1, 'the guarded path is used');
        assert.strictEqual(result.output.body, 'screened ok');
        assert.strictEqual(state._templateWarnings.length, 1);
        assert.match(state._templateWarnings[0], /AUTOMATION_ALLOW_PRIVATE_TARGETS/);
        // A refusal on that path names the flag, not the per-step switch.
        safeFetchImpl = async () => { throw new FakePrivateAddressError('internal.local'); };
        await assert.rejects(() => execHttpRequest(step, {}, baseState(), 'live'), /AUTOMATION_ALLOW_PRIVATE_TARGETS/);
    } finally {
        global.fetch = originalFetch;
    }
});

test('an unsupported URL scheme is rejected before any fetch happens', async () => {
    safeFetchCalls.length = 0;
    const step = { id: 'h1', type: 'http_request', url: 'ftp://example.com/file' };
    await assert.rejects(
        () => execHttpRequest(step, {}, baseState(), 'live'),
        /unsupported URL scheme/i,
    );
    assert.strictEqual(safeFetchCalls.length, 0);
});

test('a malformed URL is rejected with a clear message', async () => {
    const step = { id: 'h1', type: 'http_request', url: 'not a url at all' };
    await assert.rejects(
        () => execHttpRequest(step, {}, baseState(), 'live'),
        /invalid URL/i,
    );
});

test('an aborted (timed-out) request surfaces a clear timeout message', async () => {
    safeFetchImpl = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    const step = { id: 'h1', type: 'http_request', url: 'https://api.example.com/slow', timeoutMs: 1000 };
    await assert.rejects(
        () => execHttpRequest(step, {}, baseState(), 'live'),
        /timed out after 1000ms/i,
    );
});

// ── Feature C: step.auth = { connectionId } credential injection ────

test('no step.auth → credential resolution is never touched (back-compat path)', async () => {
    authState.calls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'ok' });
    await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x' }, {}, baseState(), 'live');
    await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x', auth: null }, {}, baseState(), 'live');
    assert.strictEqual(authState.calls.length, 0);
});

test('auth: injected credential header replaces a manual Authorization header case-insensitively', async () => {
    safeFetchCalls.length = 0;
    authState.calls.length = 0;
    authState.impl = async () => ({ headers: { Authorization: 'Bearer tok-cred-1' }, maskValues: ['tok-cred-1', 'Bearer tok-cred-1'], label: 'Cred', accessMode: 'own' });
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'ok' });
    const step = {
        id: 'h1', type: 'http_request', url: 'https://api.example.com/x',
        headers: { authorization: 'Bearer manual-typed', 'X-Other': 'kept' },
        auth: { connectionId: 'conn-1' },
    };
    const ctx = { userId: 'u1', orgId: 'orgA', userGroupIds: ['g1'] };
    await execHttpRequest(step, ctx, baseState(), 'live');
    const sent = safeFetchCalls[0].opts.headers;
    assert.strictEqual(sent.Authorization, 'Bearer tok-cred-1', 'credential header wins');
    assert.ok(!('authorization' in sent), 'lowercase manual duplicate removed');
    assert.strictEqual(sent['X-Other'], 'kept', 'unrelated headers untouched');
    // step settings + run ctx are forwarded to httpAuth
    assert.strictEqual(authState.calls[0].args.connectionId, 'conn-1');
    assert.strictEqual(authState.calls[0].args.blockPrivateTargets, true);
    assert.strictEqual(authState.calls[0].ctx.userId, 'u1');
});

test('auth: mask values land in runState[MASK_VALUES] and flow out via secretValuesFor', async () => {
    authState.impl = async () => ({ headers: { 'X-API-Key': 'key-raw-9' }, maskValues: ['key-raw-9'], label: 'Cred', accessMode: 'own' });
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'ok' });
    const runState = baseState();
    await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x', auth: { connectionId: 'conn-2' } }, {}, runState, 'live');
    assert.deepStrictEqual(runState[MASK_VALUES], ['key-raw-9']);
    assert.ok(secretValuesFor(runState).includes('key-raw-9'), 'recordRunStep chokepoint sees the needle');
    assert.ok(!JSON.stringify(runState).includes('key-raw-9'), 'Symbol key is invisible to JSON/templates');
});

test('auth: mask values are registered even when the fetch itself throws', async () => {
    authState.impl = async () => ({ headers: { Authorization: 'Bearer tok-cred-X' }, maskValues: ['tok-cred-X', 'Bearer tok-cred-X'], label: 'Cred', accessMode: 'own' });
    safeFetchImpl = async () => { throw new Error('boom'); };
    const runState = baseState();
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x', auth: { connectionId: 'conn-3' } }, {}, runState, 'live'),
        /http_request: boom/,
    );
    assert.ok(runState[MASK_VALUES].includes('tok-cred-X'), 'needles present before the throw is recorded');
});

test('a network failure is classed http_unreachable, not the generic integration class', async () => {
    safeFetchImpl = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x' }, {}, baseState(), 'live'),
        (e) => e.errorClass === 'http_unreachable' && /http_request: fetch failed/.test(e.message),
    );
    safeFetchImpl = async () => { throw new Error('boom'); };
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x' }, {}, baseState(), 'live'),
        (e) => e.errorClass === undefined,
    );
});

test('dry-run: a GET WITH auth is synthesized — credentials are never resolved in dry-run', async () => {
    safeFetchCalls.length = 0;
    authState.calls.length = 0;
    authState.impl = async () => { throw new Error('must not be called'); };
    const step = { id: 'h1', type: 'http_request', method: 'GET', url: 'https://api.example.com/x', auth: { connectionId: 'conn-4' } };
    const result = await execHttpRequest(step, {}, baseState(), 'dry_run');
    assert.strictEqual(result.dryRunSynthesised, true);
    assert.strictEqual(result.output._dryRun, true);
    assert.strictEqual(authState.calls.length, 0, 'no authorize/decrypt in dry-run');
    assert.strictEqual(safeFetchCalls.length, 0, 'no network call in dry-run');
});

test('dry-run: a GET WITHOUT auth still executes live (reads-live convention unchanged)', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'live data' });
    const result = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x' }, {}, baseState(), 'dry_run');
    assert.strictEqual(safeFetchCalls.length, 1);
    assert.strictEqual(result.output.body, 'live data');
});

test('auth: a target-API 401 evicts the cached token (retry refetches) but still returns the response', async () => {
    authState.evicted.length = 0;
    authState.impl = async () => ({ headers: { Authorization: 'Bearer tok-stale' }, maskValues: ['tok-stale'], label: 'Cred', accessMode: 'own' });
    safeFetchImpl = async () => fakeResponse({ status: 401, body: 'unauthorized' });
    const result = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x', auth: { connectionId: 'conn-401' } }, {}, baseState(), 'live');
    assert.deepStrictEqual(authState.evicted, ['conn-401']);
    assert.strictEqual(result.output.status, 401, 'response is still surfaced, connection NOT flagged');
});

test('auth: a non-401 response does not evict', async () => {
    authState.evicted.length = 0;
    authState.impl = async () => ({ headers: { Authorization: 'Bearer tok-ok' }, maskValues: ['tok-ok'], label: 'Cred', accessMode: 'own' });
    safeFetchImpl = async () => fakeResponse({ status: 403, body: 'forbidden' });
    await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://api.example.com/x', auth: { connectionId: 'conn-403' } }, {}, baseState(), 'live');
    assert.deepStrictEqual(authState.evicted, []);
});

// ── output.data — the parsed body ─────────────────────────────────────────
//
// `body` is a string, always has been, and stays one: templates and refs all
// over the product already read it as text. But a string can never satisfy
// `arrayRef` or `repeat_for_each`, both of which demand a real array — so a
// JSON API was unusable as a LIST. `data` is the same body, parsed, added
// alongside.

const jsonList = '[{"summary":"one","state":"Open"},{"summary":"two","state":"Done"}]';

test('a JSON response gains `data` while `body` stays exactly the same string', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: jsonList });
    const step = { id: 'h1', type: 'http_request', url: 'https://api.example.com/issues' };
    const { output } = await execHttpRequest(step, {}, baseState(), 'live');
    assert.strictEqual(output.body, jsonList, 'body must not change type or content');
    assert.ok(Array.isArray(output.data), 'data should be a real array');
    assert.strictEqual(output.data.length, 2);
    assert.strictEqual(output.data[0].summary, 'one');
});

test('a JSON content-type with parameters still parses', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/vnd.api+json; charset=utf-8' }, body: '{"a":1}' });
    const { output } = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live');
    assert.deepStrictEqual(output.data, { a: 1 });
});

test('a non-JSON response gains nothing — its output is what it always was', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'text/csv' }, body: 'a,b\n1,2' });
    const { output } = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live');
    assert.strictEqual(output.body, 'a,b\n1,2');
    assert.ok(!('data' in output), 'no data key for a non-JSON body');
});

test('a JSON content-type with a malformed body does not throw and adds no data', async () => {
    // Someone else's server returning nonsense must not stop the automation.
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"a":1' });
    const { output } = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live');
    assert.strictEqual(output.body, '{"a":1');
    assert.ok(!('data' in output));
});

test('a BOM in front of the JSON is tolerated', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: '\uFEFF{"a":1}' });
    const { output } = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live');
    assert.deepStrictEqual(output.data, { a: 1 });
});

test('an empty JSON body adds no data', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 204, headers: { 'content-type': 'application/json' }, body: '' });
    const { output } = await execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live');
    assert.ok(!('data' in output));
});

test('a body over the cap throws BEFORE parsing is ever attempted — half a document is worse than the text', async () => {
    // BFSF-436: this used to assert `truncated:true` with no `data` key —
    // parseHttpBody's own "never parse a truncated body" rule. Now the step
    // never gets that far: it fails outright, so parseHttpBody is never even
    // called for a body over the cap.
    const huge = '[' + '{"x":1},'.repeat(200_000);
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: huge });
    await assert.rejects(
        () => execHttpRequest({ id: 'h1', type: 'http_request', url: 'https://x.test/' }, {}, baseState(), 'live'),
        /response body exceeded the 1 MiB limit/,
    );
});

test('parseResponse:never leaves a JSON response unparsed', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    const step = { id: 'h1', type: 'http_request', url: 'https://x.test/', parseResponse: 'never' };
    const { output } = await execHttpRequest(step, {}, baseState(), 'live');
    assert.ok(!('data' in output));
});

test('parseResponse:always parses a body the server mislabels', async () => {
    // Plenty of APIs answer JSON with text/plain; this is the escape hatch.
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'text/plain' }, body: '{"a":1}' });
    const step = { id: 'h1', type: 'http_request', url: 'https://x.test/', parseResponse: 'always' };
    const { output } = await execHttpRequest(step, {}, baseState(), 'live');
    assert.deepStrictEqual(output.data, { a: 1 });
});

test('parseResponse:always still does not throw on nonsense', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'text/plain' }, body: 'not json at all' });
    const step = { id: 'h1', type: 'http_request', url: 'https://x.test/', parseResponse: 'always' };
    const { output } = await execHttpRequest(step, {}, baseState(), 'live');
    assert.ok(!('data' in output));
});

test('an unknown parseResponse value falls back to auto rather than refusing', async () => {
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    const step = { id: 'h1', type: 'http_request', url: 'https://x.test/', parseResponse: 'sometimes' };
    const { output } = await execHttpRequest(step, {}, baseState(), 'live');
    assert.deepStrictEqual(output.data, { a: 1 });
});

// ── "Ask this web service only once" — PLACEMENT ────────────────────────────
//
// The whole policy lives in httpCache.js and is matrix-tested there. What can
// only be tested HERE is where the two call sites sit in this function, which
// is the security property: the read is after the credential gate and after
// the guard, and the write is before the output guard.
//
// These use the RUN-MEMO tier only. It needs no store and no org policy, so a
// failure here is unambiguously about placement. The durable tier — its ledger
// row and its conditional revalidation — is in execOutbound.httpCache.test.js.

const { createToolMemo } = require('./toolMemo');

/** A memo that records every look-up, so "never consulted" is assertable. */
function spyMemo() {
    const memo = createToolMemo();
    const peeks = [];
    return {
        ...memo,
        peeks,
        peek: (k) => { peeks.push(k); return memo.peek(k); },
    };
}

const CACHE_CTX = () => ({ userId: 'u1', orgId: 'org-a', _toolMemo: spyMemo() });
const CACHED_STEP = {
    id: 'h1', type: 'http_request', method: 'GET',
    url: 'https://api.example.com/rates', askOnce: true,
};

test('placement: a revoked credential throws BEFORE the cache is ever consulted', async () => {
    // resolveHttpAuthHeaders is not a header renderer — it re-reads the
    // connection row and re-evaluates the grant join for revocation and expiry
    // on EVERY run. Hoisting the cache read above it would keep a revoked lend
    // flowing for a whole TTL with no ledger row and no refusal.
    safeFetchCalls.length = 0;
    const ctx = CACHE_CTX();
    authState.impl = async () => { throw new Error('http_request: the referenced HTTP credential is not available.'); };
    await assert.rejects(
        () => execHttpRequest({ ...CACHED_STEP, auth: { connectionId: 'conn-revoked' } }, ctx, baseState(), 'live'),
        /not available/,
    );
    assert.deepStrictEqual(ctx._toolMemo.peeks, [],
        'the cache must never be reached past a credential the runner just refused');
    assert.strictEqual(safeFetchCalls.length, 0);
});

test('a second identical call in one run does not dispatch again', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({
        status: 200, headers: { 'content-type': 'application/json' }, body: '{"rate":1.09}',
    });
    const ctx = CACHE_CTX();
    const first = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    const second = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 1, 'the second call must come from the memo');
    assert.strictEqual(second.reused, 'run');
    // The identical guard tail, so a hit and a live call are the same shape
    // downstream — including the parsed `data` a collection step binds to.
    assert.deepStrictEqual(second.output, first.output);
    assert.deepStrictEqual(second.output.data, { rate: 1.09 });
});

test('a hit re-derives data under THIS step parseResponse, not the one that stored it', async () => {
    // parseResponse is deliberately out of the key: the stored value is the
    // pre-parse response, so two steps sharing an answer each read it their way.
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, headers: { 'content-type': 'text/plain' }, body: '{"a":1}' });
    const ctx = CACHE_CTX();
    const loose = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.ok(!('data' in loose.output), 'auto must not parse a text/plain body');
    const strict = await execHttpRequest({ ...CACHED_STEP, parseResponse: 'always' }, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 1);
    assert.deepStrictEqual(strict.output.data, { a: 1 });
});

test('a step with blockPrivateTargets:false never caches at all', async () => {
    // A refusal, not a key component: no fetch happens on a hit, so the SSRF
    // guard's refusal never fires and re-enabling it would not undo the leak.
    safeFetchCalls.length = 0;
    let bareFetches = 0;
    const realFetch = global.fetch;
    global.fetch = async () => { bareFetches++; return fakeResponse({ status: 200, body: 'ok' }); };
    process.env.AUTOMATION_ALLOW_PRIVATE_TARGETS = '1';
    try {
        const ctx = CACHE_CTX();
        const step = { ...CACHED_STEP, blockPrivateTargets: false };
        await execHttpRequest(step, ctx, baseState(), 'live');
        await execHttpRequest(step, ctx, baseState(), 'live');
        assert.strictEqual(bareFetches, 2, 'both calls must be dispatched for real');
        assert.deepStrictEqual(ctx._toolMemo.peeks, [], 'it was never eligible, so it is not even a miss');
    } finally {
        global.fetch = realFetch;
        delete process.env.AUTOMATION_ALLOW_PRIVATE_TARGETS;
    }
});

test('a write method DOES reuse now — the second POST is served from the memo', async () => {
    // The owner's call, taken 2026-09-02: a POST that only searches is the
    // common case, and refusing it refused the feature. The cost is stated in
    // httpCache.js and warned about by the validator — on a POST that CREATES
    // something, this second call silently not happening is the whole hazard.
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'results' });
    const ctx = CACHE_CTX();
    const step = { ...CACHED_STEP, method: 'POST', body: '{}' };
    await execHttpRequest(step, ctx, baseState(), 'live');
    await execHttpRequest(step, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 1, 'the second identical POST was served from the run memo');
});

test('two different POST bodies are two different calls', async () => {
    // The guard that makes the above safe for a search API.
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'results' });
    const ctx = CACHE_CTX();
    await execHttpRequest({ ...CACHED_STEP, method: 'POST', body: '{"q":"a"}' }, ctx, baseState(), 'live');
    await execHttpRequest({ ...CACHED_STEP, method: 'POST', body: '{"q":"b"}' }, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 2, 'a different body must not be served the first answer');
});

test('a dry run neither reuses nor stores', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'preview' });
    const ctx = CACHE_CTX();
    await execHttpRequest(CACHED_STEP, ctx, baseState(), 'dry_run');
    await execHttpRequest(CACHED_STEP, ctx, baseState(), 'dry_run');
    assert.strictEqual(safeFetchCalls.length, 2, 'a preview must show what the service says now');
    assert.deepStrictEqual(ctx._toolMemo.peeks, []);
});

test('nothing is stored when the dispatch throws', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => { throw new Error('socket hang up'); };
    const ctx = CACHE_CTX();
    await assert.rejects(() => execHttpRequest(CACHED_STEP, ctx, baseState(), 'live'));
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'now it works' });
    const after = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.strictEqual(after.output.body, 'now it works', 'a transient failure must not become the answer');
    assert.strictEqual(safeFetchCalls.length, 2);
});

test('BFSF-436: a truncated response with askOnce set is never cached — the throw runs before httpCache.store', async () => {
    // The truncation check now sits before httpCache.store is even called, so
    // this is really the same guarantee as "nothing is stored when the
    // dispatch throws" above, for the one failure mode that used to reach
    // `store` and get refused there (httpCache.storability already excludes
    // `out.truncated`) instead of never reaching it at all.
    safeFetchCalls.length = 0;
    const big = 'x'.repeat(1024 * 1024 + 1);
    safeFetchImpl = async () => fakeResponse({ status: 200, body: big });
    const ctx = CACHE_CTX();
    await assert.rejects(
        () => execHttpRequest(CACHED_STEP, ctx, baseState(), 'live'),
        /response body exceeded the 1 MiB limit/,
    );
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'small now' });
    const after = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.strictEqual(after.output.body, 'small now', 'the failed oversized call must never have been cached');
    assert.strictEqual(safeFetchCalls.length, 2, 'the retry must dispatch for real, not reuse a truncated answer');
});

test('a failing status is dispatched again — a cached 401 would defeat the retry', async () => {
    safeFetchCalls.length = 0;
    let n = 0;
    safeFetchImpl = async () => (++n === 1
        ? fakeResponse({ status: 401, body: 'nope' })
        : fakeResponse({ status: 200, body: 'ok' }));
    const ctx = CACHE_CTX();
    await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    const second = await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 2);
    assert.strictEqual(second.output.status, 200);
});

test('a response that sets a cookie is dispatched again — a stored session is replayable', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({
        status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'sid=abc; HttpOnly' }, body: '{}',
    });
    const ctx = CACHE_CTX();
    await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    await execHttpRequest(CACHED_STEP, ctx, baseState(), 'live');
    assert.strictEqual(safeFetchCalls.length, 2);
});

test('two calls differing only in a template-resolved URL do not share an answer', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async (url) => fakeResponse({ status: 200, body: url });
    const ctx = CACHE_CTX();
    const step = { ...CACHED_STEP, url: 'https://api.example.com/rates/{{trigger.output.id}}' };
    const a = await execHttpRequest(step, ctx, baseState({ trigger: { output: { id: '1' } } }), 'live');
    const b = await execHttpRequest(step, ctx, baseState({ trigger: { output: { id: '2' } } }), 'live');
    assert.strictEqual(safeFetchCalls.length, 2);
    assert.notStrictEqual(a.output.body, b.output.body);
});

// ── A JSON body stays JSON (bind.interpolateJsonBody) ───────────────────────
//
// The editor teaches `{"key": "{{trigger.output.value}}"}`. Plain text
// templating made that body invalid JSON for every value holding a quote, a
// newline or a backslash, and for every empty value: an API refusing the call
// for SOME records only. A JSON-shaped body is now filled by where each
// placeholder stands; a non-JSON body, or a declared non-JSON Content-Type,
// keeps the plain templating.

const jsonBodyState = () => baseState({ trigger: { output: { summary: 'He said "ship it"\nline\\two', empty: null, list: ['a', 'b'] } } });
async function sentBody(extra) {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: 'ok' });
    await execHttpRequest({ id: 'h1', type: 'http_request', method: 'POST', url: 'https://api.example.com/x', ...extra }, {}, jsonBodyState(), 'live');
    return safeFetchCalls[0].opts.body;
}

test('JSON body: mapped text with quotes and newlines stays valid JSON; empty becomes null; a quoted list is the list', async () => {
    const body = await sentBody({ body: '{"text":"{{trigger.output.summary}}","v":{{trigger.output.empty}},"to":"{{trigger.output.list}}"}' });
    assert.deepStrictEqual(JSON.parse(body), { text: 'He said "ship it"\nline\\two', v: null, to: ['a', 'b'] });
});

test('JSON body: a declared text Content-Type and a form body keep the plain templating', async () => {
    assert.strictEqual(
        await sentBody({ headers: { 'Content-Type': 'text/plain' }, body: '{"text":"{{trigger.output.list}}"}' }),
        '{"text":"["a","b"]"}',
    );
    assert.strictEqual(await sentBody({ body: 'a={{trigger.output.list}}&b=1' }), 'a=["a","b"]&b=1');
});

// ── step.query: the final URL reaches the fetch, a step without query is
// unchanged, and errors name the setting ─────────────────────────────────
const { describeStepError } = require('../../utils/stepErrorInfo');
const queryState = (over = {}) => ({ trigger: { output: {} }, steps: {}, vars: {}, secrets: {}, loop: {}, _templateWarnings: [], ...over });

test('step.query is serialised into the URL that is fetched, domain bound', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: '{}' });
    const step = {
        id: 'h', type: 'http_request',
        url: 'https://{{trigger.output.domain}}.example.nl/api/tickets',
        query: { mode: 'json', json: '{"builder":[{"orderByDesc":"created_at"},{"with":["categories"]},{"paginate":{{trigger.output.size}}}]}' },
    };
    await execHttpRequest(step, {}, queryState({ trigger: { output: { domain: 'acme', size: 5 } } }), 'live');
    assert.strictEqual(safeFetchCalls[0].url, 'https://acme.example.nl/api/tickets?builder%5B0%5D%5BorderByDesc%5D=created_at&builder%5B1%5D%5Bwith%5D%5B0%5D=categories&builder%5B2%5D%5Bpaginate%5D=5');
});

test('a step without query keeps its hand-written URL byte for byte', async () => {
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => fakeResponse({ status: 200, body: '{}' });
    const url = 'https://x.example.nl/api?builder%5B0%5D%5Ba%5D=b&page=1';
    await execHttpRequest({ id: 'h', type: 'http_request', url }, {}, queryState(), 'live');
    assert.strictEqual(safeFetchCalls[0].url, url);
});

test('invalid query JSON fails with a coded, explained error', async () => {
    const step = { id: 'h', type: 'http_request', url: 'https://x.example.nl/a', query: { mode: 'json', json: '{oops' } };
    await assert.rejects(() => execHttpRequest(step, {}, queryState(), 'live'), (e) => {
        assert.strictEqual(e.stepErrorCode, 'http_query_invalid');
        const info = describeStepError(e, { step });
        assert.strictEqual(info.code, 'http_query_invalid');
        assert.match(info.cause, /Query parameters/);
        assert.match(info.cause, /JSON is not valid/);
        return true;
    });
});

test('an invalid URL is classified as a URL problem, not a generic bad value', async () => {
    const step = { id: 'h', type: 'http_request', url: 'https://{{trigger.output.nope}}' };
    await assert.rejects(() => execHttpRequest(step, {}, queryState(), 'live'), (e) => {
        assert.match(e.message, /invalid URL/i);
        assert.strictEqual(describeStepError(e, { step }).code, 'http_url_invalid');
        return true;
    });
});

test('the callback delivery credential stays private even when the recipient echoes it', async t => {
    const { savedWait, callbackHash, DurableWaitRequired } = require('./durableWait.mts');
    const previous = process.env.PUBLIC_BASE_URL;
    process.env.PUBLIC_BASE_URL = 'https://bee.example.test';
    t.after(() => {
        if (previous == null) delete process.env.PUBLIC_BASE_URL;
        else process.env.PUBLIC_BASE_URL = previous;
    });
    const destination = { id: 'apply', type: 'http_request', method: 'POST', url: 'https://api.example.test/start', sendWaitCallback: true };
    const wait = { id: 'await', type: 'wait', waitMode: 'callback', callbackTimeoutSeconds: 120 };
    const ctx = { tokenVault: { all: () => ({}) }, runId: 'private-test', definition: { steps: [destination, wait], edges: [{ from: 'apply', to: 'await' }] } };
    const state = baseState();
    const log = t.mock.method(require('./safety'), 'logEgress', async () => {});
    const register = t.mock.method(require('../../stores/automationStore'), 'updateRun', async () => true);
    safeFetchCalls.length = 0;
    safeFetchImpl = async (_url, { headers }) => {
        const value = headers['X-BeeFlow-Callback-Token'];
        assert.deepEqual(register.mock.calls[0].arguments, [
            ctx.runId, { callbackTokenHash: callbackHash(value) }, { status: 'running', notCancelled: true },
        ]);
        return fakeResponse({ status: 201, body: JSON.stringify({ echo: value }), headers: { 'x-echo': value } });
    };
    await execHttpRequest(destination, ctx, state, 'dry_run');
    assert.strictEqual(register.mock.callCount(), 0);
    register.mock.mockImplementationOnce(async () => false);
    await assert.rejects(execHttpRequest(destination, ctx, state, 'live'), /run stopped/);
    register.mock.resetCalls();
    assert.strictEqual(safeFetchCalls.length, 0);
    const receipt = await execHttpRequest(destination, ctx, state, 'live');
    const [{ opts: { headers, redirect } }] = safeFetchCalls;
    const token = headers['X-BeeFlow-Callback-Token'];
    assert.equal(redirect, 'manual');
    assert.equal(token.length, 43);
    assert.equal(headers['X-BeeFlow-Callback-Url'], 'https://bee.example.test/api/automation/waits/private-test/callback');
    assert.deepStrictEqual(receipt.output, { status: 201, ok: true, headers: {}, body: null });
    await assert.rejects(savedWait(wait, ctx, 'live'), error => error instanceof DurableWaitRequired && error.tokenHash === callbackHash(token));
    safeFetchImpl = async () => fakeResponse({ status: 409, body: '{}' });
    await assert.rejects(execHttpRequest({ ...destination, acceptedStatuses: '200-299' }, ctx, state, 'live'), { errorClass: 'http_status' });
    safeFetchImpl = async () => { throw new Error('Echo ' + token); };
    await assert.rejects(execHttpRequest(destination, ctx, state, 'live'), error => !error.message.includes(token));
    assert.ok(!JSON.stringify([ctx, state, receipt, log.mock.calls.map(c => c.arguments)]).includes(token));
    await assert.rejects(execHttpRequest({ ...destination, url: 'http://api.example.test' }, ctx, state, 'live'), /fixed HTTPS/);
    await assert.rejects(execHttpRequest({ ...destination, url: 'https://api.example.test/{{trigger.output.path}}' }, ctx, state, 'live'), /fixed HTTPS/);
});

test('revoking stage access after the first page blocks the next call before loading its credential', async () => {
    safeFetchCalls.length = 0;
    authState.calls.length = 0;
    authState.impl = async () => ({ headers: { 'X-Api': 'fixture' }, maskValues: [] });
    let enabled = true;
    safeFetchImpl = async () => {
        enabled = false;
        return page({ records: [1], '@odata.nextLink': '?page=2' });
    };
    const step = { ...policyStep, httpPagination: nextUrl, auth: { connectionId: 'shared' } };
    const ctx = { userId: 'stage-principal:test', stageDispatch: async (action, id) => enabled && action === 'http_request' && id === 'shared' };
    await assert.rejects(execHttpRequest(step, ctx, baseState(), 'live'), { errorClass: 'stage_identity_scope', retryable: false });
    assert.equal(safeFetchCalls.length, 1);
    assert.equal(authState.calls.length, 1);
});
