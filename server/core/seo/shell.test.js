'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { getShell, _reset } = require('./shell');

const SHELL = '<!doctype html><html lang="en"><head><title>x</title></head><body><div id="root"></div></body></html>';
const RENDERED = SHELL.replace('</head>', '<link rel="canonical" href="https://example.test/"><script type="application/json" id="__BEEFLOW_CMS__">{}</script></head>');

/** @param {(url: string, init: RequestInit) => Response} impl */
function withFetch(impl) {
    const original = globalThis.fetch;
    /** @type {Array<{ url: string, init: RequestInit }>} */
    const calls = [];
    globalThis.fetch = /** @type {typeof fetch} */ (async (url, init) => { calls.push({ url: String(url), init: init || {} }); return impl(String(url), init || {}); });
    return { calls, restore: () => { globalThis.fetch = original; } };
}

test('asks for the file itself and does not follow a redirect', async (t) => {
    _reset();
    const f = withFetch(() => new Response(SHELL, { status: 200 }));
    t.after(f.restore);
    assert.strictEqual(await getShell({ origin: 'http://hub', now: 1 }), SHELL);
    assert.strictEqual(f.calls[0].url, 'http://hub/index.html');
    assert.strictEqual(f.calls[0].init.redirect, 'manual');
    assert.strictEqual(/** @type {Record<string, string>} */ (f.calls[0].init.headers)['X-Beeflow-Internal'], 'seo-shell');
});

test('a rendered page is refused and the last good shell is kept', async (t) => {
    _reset();
    let body = SHELL;
    const f = withFetch(() => new Response(body, { status: 200 }));
    t.after(f.restore);
    assert.strictEqual(await getShell({ origin: 'http://hub', now: 1 }), SHELL);
    body = RENDERED;
    // TTL expired: the refresh answers with a rendered page.
    assert.strictEqual(await getShell({ origin: 'http://hub', now: 1 + 10 * 60_000 }), SHELL);
});

test('a rendered page is never cached as the first shell', async (t) => {
    _reset();
    const f = withFetch(() => new Response(RENDERED, { status: 200 }));
    t.after(f.restore);
    assert.strictEqual(await getShell({ origin: 'http://hub', now: 1 }), null);
});

test('a redirect is not a shell', async (t) => {
    _reset();
    const f = withFetch(() => new Response(null, { status: 301, headers: { location: '/' } }));
    t.after(f.restore);
    assert.strictEqual(await getShell({ origin: 'http://hub', now: 1 }), null);
});
