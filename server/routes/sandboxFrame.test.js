/**
 * routes/sandboxFrame.mts: the sandbox proxy page answers only on the SANDBOX_ORIGIN host, with its own strict
 * headers, and only the declared origins an MCP App may use.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/sandboxFrame.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const express = require('express');
const { makeSandboxFrameRouter, sandboxOrigin, proxyCsp, PROXY_SCRIPT } = require('./sandboxFrame.mts');

const env = { SANDBOX_ORIGIN: 'https://sandbox.example.com', CLIENT_PUBLIC_HOST: 'app.example.com', CLIENT_PROTOCOL: 'https' };
const app = express();
app.use('/api/sandbox', makeSandboxFrameRouter(env));
app.use('/api/sandbox-off', makeSandboxFrameRouter({}));
const server = app.listen(0);
after(() => server.close());

function get(path, host) {
    return new Promise((resolve, reject) => {
        const req = http.request({ port: server.address().port, path, headers: { host } }, (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.on('error', reject);
        req.end();
    });
}

test('404 on the app host, on any other host, and when SANDBOX_ORIGIN is not set', async () => {
    assert.strictEqual((await get('/api/sandbox/frame', 'app.example.com')).status, 404);
    assert.strictEqual((await get('/api/sandbox/frame', 'evil.example.net')).status, 404);
    assert.strictEqual((await get('/api/sandbox-off/frame', 'sandbox.example.com')).status, 404);
});

test('on the sandbox host: the relay page, framed only by the web app, no network, no cache', async () => {
    const r = await get('/api/sandbox/frame', 'sandbox.example.com');
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.includes(PROXY_SCRIPT));
    const csp = r.headers['content-security-policy'];
    for (const part of ["default-src 'none'", "connect-src 'none'", 'frame-ancestors https://app.example.com', "base-uri 'none'", "form-action 'none'"]) {
        assert.ok(csp.includes(part), part);
    }
    assert.ok(!csp.includes('https:;') && !csp.includes(' https: '), 'no blanket https source');
    assert.strictEqual(r.headers['cache-control'], 'no-store');
    assert.strictEqual(r.headers['referrer-policy'], 'no-referrer');
    assert.strictEqual(r.headers['x-frame-options'], undefined);
    assert.strictEqual(r.headers['set-cookie'], undefined);
});

test('declared origins reach the policy; a path, http, a bare wildcard or too many is a 400', async () => {
    const ok = await get('/api/sandbox/frame?connect=https://api.example.org,wss://live.example.org&resource=https://*.cdn.example.org', 'sandbox.example.com');
    assert.strictEqual(ok.status, 200);
    assert.ok(ok.headers['content-security-policy'].includes('connect-src https://api.example.org wss://live.example.org'));
    assert.ok(ok.headers['content-security-policy'].includes("img-src data: blob: https://*.cdn.example.org"));
    const many = Array.from({ length: 17 }, (_, i) => `https://h${i}.example.org`).join(',');
    for (const q of ['connect=http://a.example.org', 'connect=https://a.example.org/x', 'resource=*', `connect=${many}`, 'resource=wss://a.example.org']) {
        assert.strictEqual((await get(`/api/sandbox/frame?${q}`, 'sandbox.example.com')).status, 400, q);
    }
});

test('SANDBOX_ORIGIN must be an origin: https, or http on localhost', () => {
    assert.strictEqual(sandboxOrigin({ SANDBOX_ORIGIN: 'https://sandbox.example.com/' }), 'https://sandbox.example.com');
    assert.strictEqual(sandboxOrigin({ SANDBOX_ORIGIN: 'http://localhost:5300' }), 'http://localhost:5300');
    for (const v of ['http://sandbox.example.com', 'https://sandbox.example.com/path', 'not a url', '']) {
        assert.strictEqual(sandboxOrigin({ SANDBOX_ORIGIN: v }), null, v);
    }
    assert.ok(proxyCsp([], [], null).includes("frame-ancestors 'none'"));
});
