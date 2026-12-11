/**
 * generate_video in an incognito chat: the video reaches the browser as a data: address and is stored nowhere;
 * the model gets no address. Any other chat keeps it in the person's own storage.
 *
 * Run: cd server && node --test core/tools/videoGenTool.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const configStore = require('../../stores/configStore');
const usageStore = require('../../stores/usageStore');
const storageStore = require('../../stores/storageStore');
const { googleAdapter } = require('../providers');
const { executeVideoGenTool } = require('./videoGenTool');

const VIDEO = Buffer.from('mp4-bytes');

/** @param {import('node:test').TestContext} t */
function stubs(t) {
    t.mock.method(configStore, 'getSecret', async () => 'key');
    t.mock.method(googleAdapter, 'generateVideo', async () => ({ videoBase64: VIDEO.toString('base64'), mimeType: 'video/mp4' }));
    t.mock.method(usageStore, 'logUsage', async () => {});
    t.mock.method(storageStore, 'isAvailable', () => true);
    t.mock.method(storageStore, 'buildKey', (/** @type {string} */ u, /** @type {string} */ c, /** @type {string} */ f) => `users/${u}/${c}/${f}`);
    t.mock.method(storageStore, 'buildProxyUrl', (/** @type {string} */ k) => `/api/storage/file/${k}`);
    t.mock.method(storageStore, 'uploadFile', async () => {});
    return t.mock.method(storageStore, 'uploadSealedFile', async () => {});
}

test('an incognito chat: the video goes to the browser only', async (t) => {
    const upload = stubs(t);
    /** @type {Array<{ event: string, data: Record<string, unknown> }>} */
    const sent = [];
    const out = await executeVideoGenTool({ prompt: 'waves' }, (event, data) => sent.push({ event, data }), /** @type {any} */ ({ session: { user: { id: 'u1' } } }), null, { userId: 'u1', incognito: true });
    assert.strictEqual(out.success, true);
    assert.strictEqual(out.videoUrl, null);
    assert.strictEqual(upload.mock.callCount(), 0);
    const video = sent.find((s) => s.event === 'video');
    assert.strictEqual(video?.data.url, `data:video/mp4;base64,${VIDEO.toString('base64')}`);
});

test('any other chat keeps the video in the person\'s own storage', async (t) => {
    const upload = stubs(t);
    const out = await executeVideoGenTool({ prompt: 'waves' }, () => {}, /** @type {any} */ ({ session: { user: { id: 'u1' } } }), null, { userId: 'u1' });
    assert.strictEqual(upload.mock.callCount(), 1);
    assert.match(String(out.videoUrl), /^\/api\/storage\/file\/users\/u1\/videos\//);
});

test('a video made in a conversation is recorded as a file of that conversation, so a delete removes it', async (t) => {
    stubs(t);
    const { laterFileRecords } = require('../../stores/agent/conversationFiles.mts');
    const record = t.mock.method(laterFileRecords, 'record', async () => {});
    await executeVideoGenTool({ prompt: 'waves' }, () => {}, /** @type {any} */ ({ session: { user: { id: 'u1' } } }), null, { userId: 'u1', conversationId: 'c1' });
    assert.strictEqual(record.mock.callCount(), 1);
    const [conversationId, key] = record.mock.calls[0].arguments;
    assert.strictEqual(conversationId, 'c1');
    assert.match(String(key), /^users\/u1\/videos\/video_\d+_[0-9a-f]+\.mp4$/);
    // Without a conversation (or in an incognito chat) nothing is recorded.
    await executeVideoGenTool({ prompt: 'waves' }, () => {}, /** @type {any} */ ({ session: { user: { id: 'u1' } } }), null, { userId: 'u1' });
    await executeVideoGenTool({ prompt: 'waves' }, () => {}, /** @type {any} */ ({ session: { user: { id: 'u1' } } }), null, { userId: 'u1', conversationId: 'c1', incognito: true });
    assert.strictEqual(record.mock.callCount(), 1);
});
