'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { normalizeAllowedHosts, hostAllowed, keepInOneTab, settlePage, _internals } = require('./pageGuard');

const { requestPermitted } = _internals;

/** @param {string} url @param {boolean} [nav] */
const req = (url, nav = true) => ({ url: () => url, isNavigationRequest: () => nav });
const allPublic = async () => true;

test('normalizeAllowedHosts: bare lower-case hosts, scheme, path and port dropped; empty means no list', () => {
    assert.deepStrictEqual(normalizeAllowedHosts(['https://Example.com/path', 'http://shop.test:8080', ' docs.example.org ']), ['example.com', 'shop.test', 'docs.example.org']);
    assert.strictEqual(normalizeAllowedHosts([]), null);
    assert.strictEqual(normalizeAllowedHosts(['', null]), null);
    assert.strictEqual(normalizeAllowedHosts('example.com'), null);
});

test('hostAllowed: the host and its subdomains, never a look-alike', () => {
    assert.strictEqual(hostAllowed('example.com', ['example.com']), true);
    assert.strictEqual(hostAllowed('www.EXAMPLE.com', ['example.com']), true);
    assert.strictEqual(hostAllowed('evilexample.com', ['example.com']), false);
    assert.strictEqual(hostAllowed('example.com.evil.test', ['example.com']), false);
});

test('requestPermitted: http(s) to a public host only', async () => {
    const rules = { hosts: null, hostIsPublic: allPublic };
    assert.strictEqual(await requestPermitted(req('https://example.com/'), rules), true);
    assert.strictEqual(await requestPermitted(req('file:///etc/passwd'), rules), false);
    assert.strictEqual(await requestPermitted(req('data:text/html,hi'), rules), false);
    assert.strictEqual(await requestPermitted(req('http://127.0.0.1:3101/api'), rules), false);
    assert.strictEqual(await requestPermitted(req('http://169.254.169.254/latest'), rules), false);
    assert.strictEqual(await requestPermitted(req('http://localhost/'), rules), false);
    assert.strictEqual(await requestPermitted(req('not a url'), rules), false);
});

test('requestPermitted: what the name resolves to decides as well', async () => {
    const rules = { hosts: null, hostIsPublic: async (h) => h !== 'rebind.test' };
    assert.strictEqual(await requestPermitted(req('https://rebind.test/'), rules), false);
    assert.strictEqual(await requestPermitted(req('https://fine.test/'), rules), true);
});

test('requestPermitted: an allowlist confines navigation, not the page\'s own subresources', async () => {
    const rules = { hosts: ['shop.test'], hostIsPublic: allPublic };
    assert.strictEqual(await requestPermitted(req('https://www.shop.test/p'), rules), true);
    assert.strictEqual(await requestPermitted(req('https://other.test/'), rules), false, 'navigation elsewhere is refused');
    assert.strictEqual(await requestPermitted(req('https://cdn.other.test/app.js', false), rules), true, 'a script from a CDN loads');
    assert.strictEqual(await requestPermitted(req('http://10.0.0.1/x.js', false), rules), false, 'the SSRF screen still applies to subresources');
});

test('keepInOneTab: registers the same-tab script when the context can, and is quiet when it cannot', async () => {
    const scripts = [];
    await keepInOneTab({ route: async () => {}, addInitScript: async (fn) => { scripts.push(fn); } });
    assert.strictEqual(scripts.length, 1);
    assert.strictEqual(scripts[0], _internals.sameTabInitScript);
    await keepInOneTab({ route: async () => {} });
});

test('settlePage: a page that never goes idle is no failure', async () => {
    const page = {
        waitForLoadState: async () => { throw new Error('Timeout 6000ms exceeded'); },
        evaluate: async () => { throw new Error('Execution context was destroyed'); },
    };
    await settlePage(page, { idleMs: 10 });
});
