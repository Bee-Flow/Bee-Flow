/**
 * Where WhisperX is and which key it gets (core/meetingNotes/whisperxEndpoint.mts): https, or
 * plain http only on this server's own network; WhisperX's own token (WHISPERX_API_KEY, else the
 * admin's whisperx_token), never the shared SERVICES_API_KEY.
 *
 * Run: cd server && node --test core/meetingNotes/whisperxEndpoint.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { resolveWhisperxEndpoint, whisperxUrlProblem, whisperxHeaders } = require('./whisperxEndpoint.mts');

/** @param {Record<string, string>} secrets */
const store = (secrets = {}) => ({ getSecret: async (/** @type {string} */ k) => secrets[k] ?? null });

test('https anywhere; plain http only on the own network', () => {
    for (const url of ['https://whisperx.example.org', 'https://203.0.113.7:8443/']) assert.equal(whisperxUrlProblem(url), null, url);
    for (const url of ['http://localhost:8787', 'http://127.0.0.1:9000', 'http://[::1]:9000', 'http://whisperx:8000', 'http://10.0.0.5', 'http://192.168.1.20:8000', 'http://172.20.0.3', 'http://host.docker.internal:8787', 'http://whisperx.beeflow.svc.cluster.local']) {
        assert.equal(whisperxUrlProblem(url), null, url);
    }
    for (const url of ['http://whisperx.example.org', 'http://203.0.113.7:8000']) assert.equal(whisperxUrlProblem(url)?.code, 'plain_http', url);
    for (const url of ['ftp://whisperx.example.org', 'not a url', 'file:///etc/passwd']) assert.equal(whisperxUrlProblem(url)?.code, 'bad_url', url);
});

test('the deployment wiring wins over the admin settings, and a trailing slash goes', async () => {
    const endpoint = await resolveWhisperxEndpoint({
        env: { WHISPERX_URL: 'https://wx.example.org/', WHISPERX_API_KEY: 'from-env' },
        store: store({ whisperx_url: 'https://admin.example.org', whisperx_token: 'from-admin' }),
    });
    assert.equal(endpoint.url, 'https://wx.example.org');
    assert.deepEqual(endpoint.headers, { 'X-API-Key': 'from-env', Authorization: 'Bearer from-env' });
});

test('without the deployment wiring the admin URL and token are used', async () => {
    const endpoint = await resolveWhisperxEndpoint({ env: {}, store: store({ whisperx_url: 'http://whisperx:8000', whisperx_token: 'from-admin' }) });
    assert.equal(endpoint.url, 'http://whisperx:8000');
    assert.deepEqual(endpoint.headers, { 'X-API-Key': 'from-admin', Authorization: 'Bearer from-admin' });
});

test('the shared SERVICES_API_KEY is never sent to WhisperX', async () => {
    const endpoint = await resolveWhisperxEndpoint({ env: { WHISPERX_URL: 'http://whisperx:8000', SERVICES_API_KEY: 'shared-sidecar-key' }, store: store() });
    assert.deepEqual(endpoint.headers, {});
    assert.equal(JSON.stringify(endpoint).includes('shared-sidecar-key'), false);
});

test('no URL, or plain http to a public host, is refused with a sentence for the administrator', async () => {
    await assert.rejects(resolveWhisperxEndpoint({ env: {}, store: store() }), { code: 'not_configured', message: /WHISPERX_URL/ });
    await assert.rejects(resolveWhisperxEndpoint({ env: { WHISPERX_URL: 'http://whisperx.example.org' }, store: store() }), { code: 'plain_http', message: /https:\/\// });
});

test('an empty token gives no credential headers', () => {
    assert.deepEqual(whisperxHeaders(''), {});
    assert.deepEqual(whisperxHeaders('  '), {});
    assert.deepEqual(whisperxHeaders(null), {});
});
