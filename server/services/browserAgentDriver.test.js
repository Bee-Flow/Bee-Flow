'use strict';

/**
 * Unit tests for the interactive browse driver (browserAgentDriver.runBrowseTask)
 * and the pw_* tools it runs (browserAgentTools.js).
 *
 * Run: node --test services/browserAgentDriver.test.js
 *
 * The driver lazily requires its heavy deps inside runBrowseTask, so we stub
 * them via require.cache before requiring the module under test:
 *   - ../core/llm/modelResolver → resolveModelForTier
 *   - ../core/providers         → getAdapter (a scripted adapter.chat that records
 *                                 the messages it was sent; supportsVision is switchable)
 *   - ../core/aiAgent           → getProviderForModel
 *   - ./browserProvider         → newSharedContext (a fake BrowserContext/Page)
 * No real browser, LLM, or network is involved.
 */

const { test } = require('node:test');
const assert = require('assert');

// ── Scriptable stubs ────────────────────────────────────────────────────────
let scriptedTurns = [];   // array of { toolCalls, content? } the fake adapter returns in order
let turnIndex = 0;
let canSee = false;       // what the fake adapter answers for supportsVision
const sentMessages = [];  // a deep copy of the messages of every adapter.chat call
let routeHandler = null;  // captured ctx.route callback
const navHistory = [];    // urls passed to page.goto
const locatorCalls = [];  // selectors passed to page.locator
const clicked = [];       // selectors whose locator was clicked
let bodyTextValue = 'Plenty of real page text that comfortably exceeds the twenty character minimum.';
let ariaTree = '- generic [ref=e1]:\n  - heading "Welkom" [level=1] [ref=e2]\n  - link "Prijzen" [ref=e3]';
let screenshotCount = 0;

function stub(relPath, exportsObj) {
    const p = require.resolve(relPath);
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj };
}

let thinkingModel = 'claude-sonnet-5';
stub('../core/llm/modelResolver', { resolveModelForTier: async () => thinkingModel });
stub('../core/providers', {
    getAdapter: () => ({
        supportsVision: () => canSee,
        chat: async (_key, _url, _model, messages) => {
            sentMessages.push(JSON.parse(JSON.stringify(messages)));
            const turn = scriptedTurns[turnIndex] || { toolCalls: [{ id: `auto${turnIndex}`, function: { name: 'pw_done', arguments: '{"summary":"done"}' } }] };
            turnIndex += 1;
            return { content: turn.content || '', toolCalls: turn.toolCalls, stopReason: turn.toolCalls?.length ? 'tool_use' : 'end_turn' };
        },
    }),
});
stub('../core/aiAgent', { getProviderForModel: async () => ({ apiKey: 'k', url: 'https://api.example', providerType: 'anthropic', providerName: 'Test' }) });

// Secure-PDF path stubs. `safeFetchImpl` / `pdfTextImpl` are reassignable per
// test so we can script a good PDF, a non-PDF body, or a fetch failure.
let safeFetchImpl = async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => Buffer.from('%PDF-1.4 fake', 'latin1') });
let pdfTextImpl = async () => 'Extracted PDF body text long enough to be a real answer for the user.';
const safeFetchCalls = [];
stub('../utils/ssrfGuard', {
    // real private-host predicates are needed by the SSRF route handler test
    isPrivateHostname: require('../utils/ssrfGuard').isPrivateHostname,
    isPrivateIp: require('../utils/ssrfGuard').isPrivateIp,
    safeFetch: (...args) => { safeFetchCalls.push(args[0]); return safeFetchImpl(...args); },
});
stub('../core/documents/pdfExtractor', { extractTextFromPDF: (...args) => pdfTextImpl(...args) });

// The route screen resolves DNS names server-side; here a fixed resolver
// stands in for dns.lookup so the SSRF test needs no network.
const ROUTE_DNS = {
    'public-site.com': [{ address: '93.184.216.34', family: 4 }],
    'evil.test': [{ address: '169.254.169.254', family: 4 }],
    'mixed.test': [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }],
};
const realRouteGuard = require('../core/http/browserRouteGuard');
stub('../core/http/browserRouteGuard', {
    ...realRouteGuard,
    makeResolvedHostScreen: (opts) => realRouteGuard.makeResolvedHostScreen({
        ...opts,
        lookup: (host, _opts, cb) => {
            const a = ROUTE_DNS[host];
            if (!a) { const e = new Error(`getaddrinfo ENOTFOUND ${host}`); e.code = 'ENOTFOUND'; return process.nextTick(cb, e); }
            process.nextTick(cb, null, a);
        },
    }),
});

// Fake Playwright page + context. route() captures the SSRF handler so a test
// can invoke it directly; goto records nav; screenshot returns a tiny buffer.
function makeLocator(selector) {
    const loc = {
        first() { return loc; },
        async innerText() { return bodyTextValue; },
        async click() { clicked.push(selector); },
        async fill() {},
        async press() {},
        async scrollIntoViewIfNeeded() {},
        async selectOption(v) { return [typeof v === 'string' ? v : v.label]; },
        async waitFor() {},
    };
    return loc;
}
function makeFakePage() {
    return {
        setDefaultTimeout() {},
        async goto(url) { navHistory.push(url); return { status: () => 200 }; },
        url() { return navHistory[navHistory.length - 1] || 'about:blank'; },
        async title() { return 'Fake Title'; },
        async waitForLoadState() {},
        async waitForTimeout() {},
        async ariaSnapshot(opts) { assert.strictEqual(opts?.mode, 'ai', 'the snapshot asks for refs'); return ariaTree; },
        locator(selector) { locatorCalls.push(selector); return makeLocator(selector); },
        getByRole(role, o) { return makeLocator(`role=${role}${o?.name ? `[${o.name}]` : ''}`); },
        getByText(text) { return makeLocator(`text=${text}`); },
        keyboard: { async press() {} },
        async goBack() { navHistory.push('https://example.com/previous'); return { status: () => 200 }; },
        frames() { return []; },
        viewportSize() { return { width: 1280, height: 800 }; },
        async evaluate() { return true; },
        async screenshot() { screenshotCount += 1; return Buffer.from([0xff, 0xd8, 0xff, screenshotCount]); },
        async close() {},
    };
}
function fakeContext(pageFactory = makeFakePage) {
    return {
        async route(_pattern, handler) { routeHandler = handler; },
        async addInitScript() {},
        async newPage() { return pageFactory(); },
        async close() {},
    };
}
stub('./browserProvider', { async newSharedContext() { return fakeContext(); } });

const { runBrowseTask, _internals } = require('./browserAgentDriver');

function resetScript() {
    scriptedTurns = [];
    turnIndex = 0;
    canSee = false;
    sentMessages.length = 0;
    navHistory.length = 0;
    locatorCalls.length = 0;
    clicked.length = 0;
    routeHandler = null;
    bodyTextValue = 'Plenty of real page text that comfortably exceeds the twenty character minimum.';
    ariaTree = '- generic [ref=e1]:\n  - heading "Welkom" [level=1] [ref=e2]\n  - link "Prijzen" [ref=e3]';
    safeFetchCalls.length = 0;
    safeFetchImpl = async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => Buffer.from('%PDF-1.4 fake', 'latin1') });
    pdfTextImpl = async () => 'Extracted PDF body text long enough to be a real answer for the user.';
    require.cache[require.resolve('./browserProvider')].exports.newSharedContext = async () => fakeContext();
}

const call = (id, name, args = {}) => ({ id, function: { name, arguments: JSON.stringify(args) } });
/** The tool results the model got, by tool_call_id, parsed. */
function toolResults() {
    const last = sentMessages[sentMessages.length - 1] || [];
    return Object.fromEntries(last.filter(m => m.role === 'tool').map(m => [m.tool_call_id, JSON.parse(m.content)]));
}

test('runBrowseTask: a missing GreenPT model stops before navigation without retrying on another host', async t => {
    resetScript();
    thinkingModel = 'greenpt/glm-5.4';
    t.after(() => { thinkingModel = 'claude-sonnet-5'; });
    const lookup = t.mock.method(require('../core/aiAgent'), 'getProviderForModel', async id => {
        if (id === thinkingModel) throw new Error('Unavailable on GreenPT EU');
        return { apiKey: 'k', providerType: 'claude' };
    });
    const result = await runBrowseTask({ task: 'Read this page', startUrl: 'https://example.com' });
    assert.match(result.error, /^no_provider_for_model/);
    assert.deepStrictEqual(lookup.mock.calls.map(c => c.arguments[0]), [thinkingModel]);
    assert.deepStrictEqual(navHistory, []);
    assert.deepStrictEqual(sentMessages, []);
});

// ── Happy path: navigate (seed) → get_text + extract → done ──────────────────

test('runBrowseTask: seed nav + extract + done returns the extracted answer, fires onFrame/onAction', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('t1', 'pw_get_text')] },
        { toolCalls: [call('t2', 'pw_extract', { text: 'The key fact the user asked about, extracted from the page.' })] },
        { toolCalls: [call('t3', 'pw_done', { summary: 'found it' })] },
    ];

    const frames = [];
    const actions = [];
    const res = await runBrowseTask({
        task: 'find the key fact',
        startUrl: 'https://example.com/article',
        onFrame: (b64, url) => frames.push({ b64, url }),
        onAction: (a) => actions.push(a),
    });

    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    assert.ok(res.answer.includes('The key fact the user asked about'), res.answer);
    assert.ok(res.answer.includes('(Source: https://example.com/article)'), 'the page address is added to a saved note');
    assert.ok(res.visitedUrls.includes('https://example.com/article'), JSON.stringify(res.visitedUrls));
    assert.ok(frames.length >= 1, 'at least one frame emitted (after seed nav)');
    assert.strictEqual(frames[0].url, 'https://example.com/article', 'a frame carries the address of the page in the picture');
    assert.ok(actions.some(a => a.tool === 'pw_get_text'), 'actions include pw_get_text');
    assert.ok(navHistory.includes('https://example.com/article'), 'seed navigation happened');
    const firstUser = sentMessages[0].find(m => m.role === 'user');
    assert.match(firstUser.content, /"preview":"Plenty of real page text/, 'the seed note carries the page preview');
});

test('runBrowseTask: no startUrl — model navigates itself, then extracts', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('n1', 'pw_navigate', { url: 'https://public.example.org/' })] },
        { toolCalls: [call('x1', 'pw_extract', { text: 'Extracted content that is definitely long enough to be a real answer.' })] },
        { toolCalls: [call('d1', 'pw_done')] },
    ];
    const res = await runBrowseTask({ task: 'research X' });
    assert.strictEqual(res.status, 'ok');
    assert.ok(res.answer.includes('Extracted content'), res.answer);
    assert.ok(res.visitedUrls.includes('https://public.example.org/'), JSON.stringify(res.visitedUrls));
});

// ── The answer when the model saved nothing ──────────────────────────────────

test('runBrowseTask: a short done with no notes and no page read yields status "empty"', async () => {
    resetScript();
    bodyTextValue = 'tiny';
    scriptedTurns = [{ toolCalls: [call('d1', 'pw_done', { summary: 'nothing useful' })] }];
    const res = await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    assert.strictEqual(res.status, 'empty', JSON.stringify(res));
});

test('runBrowseTask: a substantial done summary is the answer when nothing was saved', async () => {
    resetScript();
    const summary = 'The pricing page lists three plans: Basic at 10 euro, Team at 25 euro and Enterprise on request.';
    scriptedTurns = [{ toolCalls: [call('d1', 'pw_done', { summary })] }];
    const res = await runBrowseTask({ task: 'pricing?', startUrl: 'https://example.com/pricing' });
    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    assert.strictEqual(res.answer, summary);
});

test('runBrowseTask: notes plus a summary carry both', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('x1', 'pw_extract', { text: 'Opening hours: Monday to Saturday 7:00 to 18:00.' }), call('d1', 'pw_done', { summary: 'Found the opening hours on the contact page.' })] },
    ];
    const res = await runBrowseTask({ task: 'hours', startUrl: 'https://example.com/contact' });
    assert.ok(res.answer.includes('Opening hours'), res.answer);
    assert.ok(res.answer.includes('**Summary:** Found the opening hours'), res.answer);
});

test('runBrowseTask: a model that read a page but saved nothing still hands back that text', async () => {
    resetScript();
    bodyTextValue = 'Artikel 38A: de werkgever draagt zorg voor een veilige werkplek. '.repeat(3);
    scriptedTurns = [{ toolCalls: [call('d1', 'pw_done', { summary: 'ok' })] }];
    const res = await runBrowseTask({ task: 'lees 38A', startUrl: 'https://wetten.example/arbo' });
    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    assert.ok(res.answer.includes('the text last read from https://wetten.example/arbo'), res.answer);
    assert.ok(res.answer.includes('Artikel 38A'), res.answer);
});

test('runBrowseTask: a model that answers in plain text ends the loop with that answer', async () => {
    resetScript();
    scriptedTurns = [{ toolCalls: [], content: 'The page says the store opens at nine on weekdays and ten on Saturdays.' }];
    const res = await runBrowseTask({ task: 'when open', startUrl: 'https://example.com/' });
    assert.strictEqual(res.status, 'ok');
    assert.ok(res.answer.includes('opens at nine'), res.answer);
});

// ── Finding the way: the snapshot with refs, and acting on a ref ─────────────

test('pw_snapshot: the aria snapshot in ai mode, with element refs', async () => {
    resetScript();
    scriptedTurns = [{ toolCalls: [call('s1', 'pw_snapshot')] }, { toolCalls: [call('d1', 'pw_done', { summary: 'x' })] }];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    const results = toolResults();
    assert.strictEqual(results.s1.ok, true, JSON.stringify(results.s1));
    assert.match(results.s1.tree, /link "Prijzen" \[ref=e3\]/);
});

test('pw_snapshot: a huge tree is cut and says so', async () => {
    resetScript();
    ariaTree = '- generic [ref=e1]\n' + '  - link "x" [ref=e9]\n'.repeat(2000);
    scriptedTurns = [{ toolCalls: [call('s1', 'pw_snapshot')] }, { toolCalls: [call('d1', 'pw_done')] }];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    const r = toolResults().s1;
    assert.strictEqual(r.tree.length, 12000);
    assert.match(r.truncated, /cut at 12000/);
});

test('pw_click: a ref points the click at aria-ref; a bad ref is refused with a readable error', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('c1', 'pw_click', { ref: 'e3' }), call('c2', 'pw_click', { ref: 'e3"]; drop' })] },
        { toolCalls: [call('d1', 'pw_done')] },
    ];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    assert.ok(clicked.includes('aria-ref=e3'), JSON.stringify(clicked));
    const r = toolResults();
    assert.strictEqual(r.c1.ok, true);
    assert.strictEqual(r.c2.ok, false);
    assert.match(r.c2.error, /invalid ref/);
});

test('pw_get_text: windows over long text with nextOffset, and find answers the passages', async () => {
    resetScript();
    bodyTextValue = 'a'.repeat(15000) + ' Artikel 38A geldt hier. ' + 'b'.repeat(5000);
    scriptedTurns = [
        { toolCalls: [call('g1', 'pw_get_text'), call('g2', 'pw_get_text', { offset: 10000 }), call('g3', 'pw_get_text', { find: '38a' }), call('g4', 'pw_get_text', { find: 'nergens' })] },
        { toolCalls: [call('d1', 'pw_done')] },
    ];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    const r = toolResults();
    assert.strictEqual(r.g1.text.length, 10000);
    assert.strictEqual(r.g1.nextOffset, 10000);
    assert.strictEqual(r.g2.offset, 10000);
    assert.strictEqual(r.g2.nextOffset, 20000);
    assert.strictEqual(r.g3.totalMatches, 1);
    assert.ok(r.g3.matches[0].text.includes('Artikel 38A'), JSON.stringify(r.g3));
    assert.strictEqual(r.g4.totalMatches, 0);
});

test('pw_press: only the listed keys', async () => {
    resetScript();
    scriptedTurns = [{ toolCalls: [call('p1', 'pw_press', { key: 'Escape' }), call('p2', 'pw_press', { key: 'Control+W' })] }, { toolCalls: [call('d1', 'pw_done')] }];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    const r = toolResults();
    assert.strictEqual(r.p1.ok, true);
    assert.strictEqual(r.p2.ok, false);
});

// ── Screenshots: for the model to look at, and kept for the person ───────────

test('pw_screenshot: a model that can see gets the picture in the next message; only the newest stays', async () => {
    resetScript();
    canSee = true;
    scriptedTurns = [
        { toolCalls: [call('s1', 'pw_screenshot')] },
        { toolCalls: [call('s2', 'pw_screenshot')] },
        { toolCalls: [call('d1', 'pw_done', { summary: 'The banner shows a summer sale of thirty percent on everything.' })] },
    ];
    const res = await runBrowseTask({ task: 'what does the banner say', startUrl: 'https://shop.example/' });
    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    const third = sentMessages[2];
    const images = third.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(p => p.type === 'image_url');
    assert.strictEqual(images.length, 1, 'only the newest screenshot is kept in the context');
    assert.match(images[0].image_url.url, /^data:image\/jpeg;base64,/);
    const removed = third.flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(p => p.type === 'text' && p.text.includes('earlier screenshot'));
    assert.strictEqual(removed.length, 1);
    assert.match(sentMessages[0].find(m => m.role === 'user').content, /You can see images/);
});

test('pw_screenshot: keep:true hands the picture back for the person, even for a model that cannot see', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('s0', 'pw_screenshot'), call('s1', 'pw_screenshot', { keep: true, caption: 'Prijzenpagina' })] },
        { toolCalls: [call('d1', 'pw_done', { summary: 'Screenshot of the pricing page taken for the user.' })] },
    ];
    const res = await runBrowseTask({ task: 'screenshot van de prijzen', startUrl: 'https://example.com/prijzen' });
    const r = toolResults();
    assert.strictEqual(r.s0.ok, false, 'without sight and without keep there is nothing to do');
    assert.strictEqual(r.s1.ok, true);
    assert.strictEqual(res.screenshots.length, 1);
    assert.strictEqual(res.screenshots[0].caption, 'Prijzenpagina');
    assert.strictEqual(res.screenshots[0].url, 'https://example.com/prijzen');
    assert.ok(Buffer.isBuffer(res.screenshots[0].bytes));
    const images = sentMessages.flat().flatMap(m => (Array.isArray(m.content) ? m.content : [])).filter(p => p.type === 'image_url');
    assert.strictEqual(images.length, 0, 'a model that cannot see is sent no picture');
});

// ── SSRF: the captured route handler aborts private hosts, allows public ─────

test('runBrowseTask: ctx.route SSRF handler aborts private/loopback hosts and non-http', async () => {
    resetScript();
    scriptedTurns = [{ toolCalls: [call('d1', 'pw_done')] }];
    await runBrowseTask({ task: 't', startUrl: 'https://example.com/' });
    assert.ok(typeof routeHandler === 'function', 'a route handler was registered');

    const results = [];
    const makeRoute = (url) => ({
        request: () => ({ url: () => url, isNavigationRequest: () => true }),
        abort: (reason) => results.push({ url, action: 'abort', reason }),
        continue: () => results.push({ url, action: 'continue' }),
    });

    await routeHandler(makeRoute('https://public-site.com/page'));
    await routeHandler(makeRoute('http://169.254.169.254/latest/meta-data/'));
    await routeHandler(makeRoute('http://127.0.0.1:8000/'));
    await routeHandler(makeRoute('http://10.0.0.5/'));
    await routeHandler(makeRoute('file:///etc/passwd'));
    await routeHandler(makeRoute('https://evil.test/'));
    await routeHandler(makeRoute('https://mixed.test/'));
    await routeHandler(makeRoute('https://nxdomain.test/'));

    const byUrl = Object.fromEntries(results.map(r => [r.url, r.action]));
    assert.strictEqual(byUrl['https://public-site.com/page'], 'continue', 'public host allowed');
    assert.strictEqual(byUrl['http://169.254.169.254/latest/meta-data/'], 'abort', 'cloud metadata blocked');
    assert.strictEqual(byUrl['http://127.0.0.1:8000/'], 'abort', 'loopback blocked');
    assert.strictEqual(byUrl['http://10.0.0.5/'], 'abort', 'private range blocked');
    assert.strictEqual(byUrl['file:///etc/passwd'], 'abort', 'non-http scheme blocked');
    assert.strictEqual(byUrl['https://evil.test/'], 'abort', 'a public name resolving to the metadata address is blocked');
    assert.strictEqual(byUrl['https://mixed.test/'], 'abort', 'one private record among public ones is enough');
    assert.strictEqual(byUrl['https://nxdomain.test/'], 'abort', 'an unresolvable name is not let through');
});

test('runBrowseTask: navigating to a different public origin is allowed', async () => {
    resetScript();
    scriptedTurns = [
        { toolCalls: [call('n1', 'pw_navigate', { url: 'https://another-domain.com/' })] },
        { toolCalls: [call('x1', 'pw_extract', { text: 'Content read from a different domain, long enough to be an answer.' })] },
        { toolCalls: [call('d1', 'pw_done')] },
    ];
    const res = await runBrowseTask({ task: 't', startUrl: 'https://start.example.com/' });
    assert.strictEqual(res.status, 'ok');
    assert.ok(res.visitedUrls.includes('https://another-domain.com/'), 'followed a cross-origin link');
});

// ── Secure PDF reading ───────────────────────────────────────────────────────

test('runBrowseTask: a .pdf start URL is read via safeFetch + pdfExtractor (no page.goto), text handed to the model', async () => {
    resetScript();
    pdfTextImpl = async () => 'The compilation standard requires the file to be assembled within 60 days of the report date.';
    scriptedTurns = [
        { toolCalls: [call('x1', 'pw_extract', { text: 'Standard 4410 requires assembly within 60 days.' })] },
        { toolCalls: [call('d1', 'pw_done', { summary: 'read the pdf' })] },
    ];
    const res = await runBrowseTask({ task: 'what does this say', startUrl: 'https://example.com/docs/standaard-4410.pdf' });

    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    assert.ok(res.answer.includes('60 days'), res.answer);
    assert.ok(safeFetchCalls.includes('https://example.com/docs/standaard-4410.pdf'), 'safeFetch was used for the PDF');
    assert.ok(!navHistory.includes('https://example.com/docs/standaard-4410.pdf'), 'no browser navigation to the PDF (it is downloaded/parsed, not rendered)');
    assert.ok(res.visitedUrls.includes('https://example.com/docs/standaard-4410.pdf'), 'the PDF url is recorded as a source');
});

test('runBrowseTask: pw_navigate to a PDF mid-loop returns kind:pdf text the model can extract', async () => {
    resetScript();
    pdfTextImpl = async () => 'Body of a PDF discovered by following a link; plenty long for an answer.';
    scriptedTurns = [
        { toolCalls: [call('n1', 'pw_navigate', { url: 'https://files.example.com/report' })] }, // no .pdf suffix
        { toolCalls: [call('x1', 'pw_extract', { text: 'Key figure from the linked PDF report.' })] },
        { toolCalls: [call('d1', 'pw_done')] },
    ];
    // No .pdf suffix, so goto is attempted first; simulate the download-start throw.
    require.cache[require.resolve('./browserProvider')].exports.newSharedContext = async () => fakeContext(() => {
        const p = makeFakePage();
        p.goto = async (url) => { navHistory.push(url); throw new Error('page.goto: Download is starting'); };
        return p;
    });

    const res = await runBrowseTask({ task: 'read the report', startUrl: null });
    assert.strictEqual(res.status, 'ok', JSON.stringify(res));
    assert.ok(res.answer.includes('Key figure'), res.answer);
    assert.ok(safeFetchCalls.includes('https://files.example.com/report'), 'download-start fell back to safeFetch PDF read');
});

test('runBrowseTask: a non-PDF body at a .pdf URL surfaces an error, not fake content', async () => {
    resetScript();
    safeFetchImpl = async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => Buffer.from('<html>not a pdf</html>', 'latin1') });
    scriptedTurns = [{ toolCalls: [call('d1', 'pw_done', { summary: 'could not read' })] }];
    const res = await runBrowseTask({ task: 't', startUrl: 'https://example.com/fake.pdf' });
    // Nothing extractable → empty; the seed note carried the read error, model gave up.
    assert.strictEqual(res.status, 'empty', JSON.stringify(res));
});

// ── Pure helpers ─────────────────────────────────────────────────────────────

test('_finalize: notes first, then the summary; the text read last only when nothing else', () => {
    const { _finalize } = _internals;
    assert.strictEqual(_finalize(['note one long enough']), 'note one long enough');
    assert.strictEqual(_finalize([], { summary: 'short' }), '');
    assert.match(_finalize([], { summary: 'short', lastText: { url: 'https://x.test/', text: 'The page text that was read last.' } }), /^short\n\n\(No notes were saved; the text last read from https:\/\/x\.test\/ follows\.\)/);
    assert.ok(_finalize(['x'.repeat(70000)]).endsWith('[...truncated, 70000 chars total...]'));
});

test('_summarizeAction: names the ref, key and find text', () => {
    const { _summarizeAction } = _internals;
    assert.strictEqual(_summarizeAction('pw_click', { ref: 'e12' }), 'pw_click · [e12]');
    assert.strictEqual(_summarizeAction('pw_press', { key: 'Enter' }), 'pw_press · Enter');
    assert.strictEqual(_summarizeAction('pw_get_text', { find: '38A' }), 'pw_get_text · find "38A"');
});
