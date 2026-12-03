'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    createOfficeRenderClient, keySafeVersion,
    OfficeRenderBusyError, OfficeRenderRejectedError, OfficeRenderUnavailableError,
} = require('./client.mts');

const PDF = Buffer.from('%PDF-1.7\nbody');

/** A fake fetch that answers from a table of handlers and records the calls. */
function fakeFetch(handlers) {
    const calls = [];
    const fetch = async (url, init) => {
        calls.push({ url, init });
        const path = new URL(url).pathname;
        const h = handlers[path];
        if (!h) throw new Error('connect ECONNREFUSED');
        return h(init);
    };
    return { fetch, calls };
}

const health = (version = '1.1-lo-abc') => () => new Response(JSON.stringify({ status: 'ok', version }), { status: 200 });

test('version comes from /health and is cached for a minute', async () => {
    let t = 0;
    const { fetch, calls } = fakeFetch({ '/health': health() });
    const client = createOfficeRenderClient({ endpoint: { url: 'http://office-render:8400', apiKey: '' }, timeoutMs: 1000, fetch, now: () => t });
    assert.equal(await client.version(), '1.1-lo-abc');
    t = 59_000;
    await client.version();
    assert.equal(calls.length, 1);
    t = 61_000;
    await client.version();
    assert.equal(calls.length, 2);
    client.forgetVersion();
    await client.version();
    assert.equal(calls.length, 3);
});

test('convert posts the bytes with the format and the key, and checks the answer is a PDF', async () => {
    const { fetch, calls } = fakeFetch({
        '/convert': () => new Response(PDF, { status: 200, headers: { 'X-Converter-Version': '1.1-lo-abc' } }),
    });
    const client = createOfficeRenderClient({ endpoint: { url: 'http://office-render:8400', apiKey: 'k1' }, timeoutMs: 1234, fetch });
    const out = await client.convert({ bytes: Buffer.from('docx'), format: 'docx' });
    assert.deepEqual(out, { pdf: PDF, version: '1.1-lo-abc' });
    assert.equal(calls[0].url, 'http://office-render:8400/convert?format=docx');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer k1');
    assert.equal(calls[0].init.timeoutMs, 1234);
});

test('the answers map to unavailable, busy and rejected', async () => {
    const answer = (status, headers = {}) => createOfficeRenderClient({
        endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000,
        fetch: fakeFetch({ '/convert': () => new Response('{}', { status, headers }) }).fetch,
    }).convert({ bytes: Buffer.from('x'), format: 'xlsx' });
    const busy = await answer(429, { 'Retry-After': '3' }).catch((e) => e);
    assert.ok(busy instanceof OfficeRenderBusyError);
    assert.equal(busy.retryAfterMs, 3000);
    for (const [status, code] of [[413, 'too_large'], [415, 'unsupported_format'], [422, 'conversion_failed'], [504, 'timeout']]) {
        const e = await answer(status).catch((x) => x);
        assert.ok(e instanceof OfficeRenderRejectedError, String(status));
        assert.equal(e.code, code);
    }
    for (const status of [401, 500, 503]) await assert.rejects(answer(status), OfficeRenderUnavailableError);
    const down = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000, fetch: fakeFetch({}).fetch });
    await assert.rejects(down.convert({ bytes: Buffer.from('x'), format: 'pptx' }), OfficeRenderUnavailableError);
    await assert.rejects(down.version(), OfficeRenderUnavailableError);
});

test('an answer that is not a PDF is refused', async () => {
    const { fetch } = fakeFetch({ '/convert': () => new Response('<html>', { status: 200 }) });
    const client = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000, fetch });
    const e = await client.convert({ bytes: Buffer.from('x'), format: 'docx' }).catch((x) => x);
    assert.ok(e instanceof OfficeRenderRejectedError);
    assert.equal(e.code, 'not_a_pdf');
});

test('a converter version is reduced to characters a storage key may carry', () => {
    assert.equal(keySafeVersion('1.1-lo-abc/../x y'), '1.1-lo-abc..xy');
    assert.equal(keySafeVersion(42), '');
    assert.equal(keySafeVersion('a'.repeat(100)).length, 64);
});

test('the converter\'s own number of slots comes with its version; nothing before it answered', async () => {
    const { fetch } = fakeFetch({ '/health': () => new Response(JSON.stringify({ status: 'ok', version: 'v9', concurrency: 3, intake: 12 }), { status: 200 }) });
    const client = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000, fetch });
    assert.equal(client.slots(), null);
    assert.equal(client.intake(), null);
    await client.version();
    assert.equal(client.slots(), 3);
    assert.equal(client.intake(), 12, 'the requests it wants in flight: its slots plus room to batch');
    const noIntake = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000,
        fetch: fakeFetch({ '/health': () => new Response(JSON.stringify({ status: 'ok', version: 'v9', concurrency: 3 }), { status: 200 }) }).fetch });
    await noIntake.version();
    assert.equal(noIntake.intake(), 3, 'without intake: its slots');
    const old = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000, fetch: fakeFetch({ '/health': health() }).fetch });
    await old.version();
    assert.equal(old.slots(), null, 'a converter that does not say keeps the server default');
});

test('a conversion made ahead of need says so in a header; one somebody waits for says interactive', async () => {
    const { fetch, calls } = fakeFetch({ '/convert': () => new Response(PDF, { status: 200, headers: { 'X-Converter-Version': 'v1' } }) });
    const client = createOfficeRenderClient({ endpoint: { url: 'http://x', apiKey: '' }, timeoutMs: 1000, fetch });
    await client.convert({ bytes: Buffer.from('a'), format: 'docx', priority: 'background' });
    await client.convert({ bytes: Buffer.from('b'), format: 'docx' });
    assert.deepEqual(calls.map((c) => c.init.headers['X-Office-Priority']), ['background', 'interactive']);
});
