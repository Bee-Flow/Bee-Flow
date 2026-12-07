// @typecheck
/**
 * One load of the conversation per direct chat turn (./conversationLoad.mts).
 * Before the first token the turn read and decrypted the whole conversation
 * three times: for the tool groups it had expanded, for the history, and for
 * the session-skill state. Each read is a SELECT *, a key unwrap on `managed`
 * and a decrypt of every message, so the cost grew with the conversation.
 *
 * Run: cd server && node --test usecases/ai/directChat/conversationLoad.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createConversationLoader } = require('./conversationLoad.mts');

function fakeStore(conv) {
    /** @type {any[]} */
    const calls = [];
    return {
        calls,
        getDirectConversation: async (/** @type {any[]} */ ...args) => { calls.push(args); return conv; },
    };
}

test('the conversation is read once, without restoring tokens, however many steps ask', async () => {
    const store = fakeStore({ id: 'c1', messages: [{ role: 'user', content: '[email_1]' }] });
    const load = createConversationLoader({ conversationId: 'c1', userId: 'u1', encryption: { encryptionKey: 'k' }, store });
    const [a, b] = await Promise.all([load('c1'), load('c1')]);
    const c = await load('c1');
    assert.equal(store.calls.length, 1);
    assert.deepEqual(store.calls[0], ['c1', 'u1', { restore: false, encryptionKey: 'k' }]);
    assert.equal(a, b);
    assert.equal(b, c);
});

test('another id, or no id, is not served from the turn\'s copy', async () => {
    const store = fakeStore({ id: 'c1', messages: [] });
    const load = createConversationLoader({ conversationId: 'c1', userId: 'u1', encryption: {}, store });
    assert.equal(load('c2'), null, 'not this turn\'s conversation: the caller reads it itself');
    assert.equal(store.calls.length, 0);
    const none = createConversationLoader({ conversationId: null, userId: 'u1', encryption: {}, store });
    assert.equal(none(null), null);
    assert.equal(store.calls.length, 0);
});

test('a failed read fails every caller the same way', async () => {
    const load = createConversationLoader({
        conversationId: 'c1', userId: 'u1', encryption: {},
        store: { getDirectConversation: async () => { throw new Error('db down'); } },
    });
    await assert.rejects(load('c1'), /db down/);
    await assert.rejects(load('c1'), /db down/);
});
