'use strict';

/**
 * The page of a screen test (services/appStudioProbe.mts) reaches nothing outside its own fake
 * origin: the browser context refuses every other request (an address on the internet too), and
 * the page's own policy lets images, fonts and stylesheets come only from that origin or inline.
 * The browser is stood in for by a context that records its routes.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test services/appStudioProbe.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const provider = require('./browserProvider');
const { probeScreen, _test } = require('./appStudioProbe.mts');

const ORIGIN = 'http://probe.invalid/';
const support = {
    buildDataState: async () => ({}),
    readRuntimeBundle: async () => ({ js: 'export const mountProbe = () => {};', css: 'body{}' }),
    resolveViewport: () => ({ width: 800, height: 600 }),
    resolveScreen: (_def, id) => ({ id }),
    withHardTimeout: (p) => p,
    defaultDeps: () => ({}),
    PREVIEW_ORIGIN: ORIGIN,
    BUNDLE_JS: 'probe.js',
    BUNDLE_CSS: 'probe.css',
};

/** A context that keeps its routes; its page stops at `goto`, after every route is in place. */
function recordingContext() {
    const routes = [];
    const sockets = [];
    const page = {
        setDefaultTimeout() {}, on() {}, async route() {}, async exposeFunction() {},
        async goto() { throw new Error('stopped after set-up'); },
    };
    return { routes, sockets, context: { async route(pattern, handler) { routes.push(handler); }, async routeWebSocket(pattern, handler) { sockets.push(handler); }, async newPage() { return page; } } };
}

/** What the context's routes do with `url`: 'continue' or 'abort'. */
async function verdictOf(routes, url) {
    let verdict = null;
    const route = { request: () => ({ url: () => url }), continue: async () => { verdict = 'continue'; }, abort: async () => { verdict = 'abort'; }, fallback: async () => { verdict = 'fallback'; } };
    for (const handler of routes) await handler(route);
    return verdict;
}

test('the context of a screen test refuses every request outside the page, a public address too', async (t) => {
    const rec = recordingContext();
    const original = provider.withContext;
    provider.withContext = async (_opts, fn) => fn(rec.context);
    t.after(() => { provider.withContext = original; });
    const out = await probeScreen({
        app: { id: 'app_1', userId: 'owner' }, def: {}, model: {}, screenId: 'scr_1',
        viewer: { id: 'owner', role: 'owner', name: 'Owner' }, onAction: async () => ({ ok: true, vars: {} }),
    }, support);
    assert.equal(out.ok, false, 'the stand-in page stops at goto');
    assert.ok(rec.routes.length > 0, 'the context has a route');
    assert.equal(await verdictOf(rec.routes, 'https://93.184.216.34/pixel.png'), 'abort');
    assert.equal(await verdictOf(rec.routes, 'https://fonts.example.org/font.woff2'), 'abort');
    assert.equal(await verdictOf(rec.routes, 'data:image/png;base64,AAAA'), 'continue');
    assert.ok(rec.sockets.length > 0, 'web sockets are closed too');
});

test('the page policy keeps images, fonts and stylesheets on the page\'s own origin or inline', () => {
    const doc = _test.composeDocument({ definition: {}, screenId: 'scr_1' }, support);
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(doc)[1];
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /img-src 'self' data: blob:/);
    assert.match(csp, /font-src 'self' data:/);
    assert.match(csp, /style-src 'self' 'unsafe-inline'/);
});
