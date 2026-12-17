/**
 * What a direct-chat turn may carry (routes/ai/directChat/streamTurn.js,
 * ./turnSchema.js) — typed, not closed: the chat engine's bag carries its
 * host's extras, so an unknown key is expected here.
 *
 *   - `webSearchEnabled: "false"` searched the web; `memoryWriteEnabled:
 *     "false"` wrote the turn to memory. "false" now reads as false.
 *   - a `history` that is not a list reached `.map` after the SSE headers.
 *
 * No refused request reaches the database; the session is checked first.
 *
 * Run: cd server && node --test routes/ai/directChat/streamTurn.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../../testUtils/routeHarness');
const { DirectTurnBody } = require('./turnSchema');

const { db, api } = h.routeUnderTest(test, '/ai', () => require('./streamTurn'));
const post = (body, user) => api.call('POST', '/ai/chat/direct/stream', { body, user });

test('the keys the turn reads have the types it assumes', async () => {
    h.assertRefused(assert, await post({ message: 'hi', webSearchEnabled: 'no' }), 'body.webSearchEnabled', /true or false/);
    h.assertRefused(assert, await post({ message: 'hi', history: 'earlier' }), 'body.history', /history is a list/);
    h.assertRefused(assert, await post({ message: { text: 'hi' } }), 'body.message', /message is text/);
    assert.deepStrictEqual(db.queries, []);
});

test('"false" as text is read as false, and a host extra passes through', () => {
    const parsed = DirectTurnBody.parse({ message: 'hi', webSearchEnabled: 'false', memoryWriteEnabled: 'false', sidePanelWebpage: { id: 'w1' } });
    assert.strictEqual(parsed.webSearchEnabled, false);
    assert.strictEqual(parsed.memoryWriteEnabled, false);
    assert.deepStrictEqual(parsed.sidePanelWebpage, { id: 'w1' });
    // The Image switch rides as its own on/off flag, never as words added to the message.
    assert.strictEqual(DirectTurnBody.parse({ message: 'a bee', createImage: true }).createImage, true);
    assert.strictEqual(DirectTurnBody.parse({ message: 'a bee', createImage: 'false' }).createImage, false);
});

test('the session is checked before the body', async () => {
    const res = await post({ webSearchEnabled: 'no' }, null);
    assert.strictEqual(res.status, 401);
    assert.deepStrictEqual(db.queries, []);
});

test('an empty turn still answers as before', async () => {
    const res = await post({ attachments: [] });
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(res.body, { error: 'Message or attachments required' });
});

test('chat signals: the notice marker and the opt-out are typed, and a non-boolean opt-out is refused', async () => {
    const parsed = DirectTurnBody.parse({ message: 'hi', chatSignalsNotice: 'direct@2026-10-14T09:00:00.000Z', chatSignalsOptOut: true });
    assert.strictEqual(parsed.chatSignalsNotice, 'direct@2026-10-14T09:00:00.000Z');
    assert.strictEqual(parsed.chatSignalsOptOut, true);
    assert.strictEqual(DirectTurnBody.parse({ message: 'hi', chatSignalsOptOut: 'false' }).chatSignalsOptOut, false);
    assert.strictEqual(DirectTurnBody.parse({ message: 'hi', chatSignalsNotice: null }).chatSignalsNotice, null);

    h.assertRefused(assert, await post({ message: 'hi', chatSignalsOptOut: 'yes' }), 'body.chatSignalsOptOut', /true or false/);
    h.assertRefused(assert, await post({ message: 'hi', chatSignalsNotice: { surface: 'direct' } }), 'body.chatSignalsNotice', /chatSignalsNotice is text/);
    h.assertRefused(assert, await post({ message: 'hi', chatSignalsNotice: 'x'.repeat(121) }), 'body.chatSignalsNotice', /at most 120/);
    assert.deepStrictEqual(db.queries, []);
});

test('a turn is behind the direct-chat spend limiter (DIRECT_CHAT_RPM), after the session check', () => {
    const router = require('./streamTurn');
    assert.deepStrictEqual(h.limitersOn(router, 'post', '/chat/direct/stream'), ['direct-chat']);
});

test('an attachment carries no server file path, and a non-object attachment is refused', async () => {
    const parsed = DirectTurnBody.parse({ message: 'hi', attachments: [{ name: 'a.mp3', type: 'audio/mpeg', path: '/etc/passwd', content: 'AAAA' }] });
    assert.deepStrictEqual(parsed.attachments, [{ name: 'a.mp3', type: 'audio/mpeg', content: 'AAAA' }]);
    h.assertRefused(assert, await post({ message: 'hi', attachments: ['/etc/passwd'] }), 'body.attachments.0', /attachment is an object/);
});

test('delivery controls require authentication and a separate rate limit', async () => {
    const path = '/ai/chat/direct/control';
    assert.equal((await api.call('POST', path, { body: {}, user: null })).status, 401);
    assert.equal((await api.call('POST', path, { body: { action: 'resume', after: -1 } })).status, 400);
    assert.deepStrictEqual(h.limitersOn(require('./streamTurn'), 'post', '/chat/direct/control'), ['direct-chat-delivery']);
});
