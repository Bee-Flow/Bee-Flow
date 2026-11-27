// @typecheck
/**
 * Which stored conversation an agent turn may continue (./agentTurnConversation.mts):
 * the owner's own, or a project thread the caller may read, and only with the
 * agent the conversation belongs to.
 *
 * Run: cd server && node --test core/conversation/agentTurnConversation.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { agentTurnConversation, assertAgentTurnConversation } = require('./agentTurnConversation.mts');

/** A conversation of `agent-a`, owned by `owner`, shared into a project where `editor` and `viewer` are members. */
const ROWS = { 'conv-1': { agentId: 'agent-a', owner: 'owner', projectMembers: ['editor', 'viewer'] } };

const deps = {
    /** @param {string} id */
    agentOf: async (id) => ROWS[id]?.agentId ?? null,
    /** @param {string} id @param {string} userId */
    access: async (id, userId) => {
        const row = ROWS[id];
        if (!row) return null;
        return row.owner === userId || row.projectMembers.includes(userId) ? { canRead: true } : null;
    },
};

test('the owner continues their own conversation with its agent', async () => {
    assert.strictEqual(await agentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-a', userId: 'owner' }, deps), 'allowed');
});

test('a project member who may read the shared thread continues it', async () => {
    assert.strictEqual(await agentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-a', userId: 'editor' }, deps), 'allowed');
});

test('another person\'s conversation is refused', async () => {
    assert.strictEqual(await agentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-a', userId: 'colleague' }, deps), 'refused');
});

test('a conversation of another agent is refused, even for its owner', async () => {
    assert.strictEqual(await agentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-b', userId: 'owner' }, deps), 'refused');
});

test('an id that names no conversation starts a new one', async () => {
    assert.strictEqual(await agentTurnConversation({ conversationId: 'conv-none', agentId: 'agent-a', userId: 'owner' }, deps), 'absent');
});

test('the route answers a refused id with the 404 of an unknown conversation', async () => {
    await assert.rejects(
        assertAgentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-a', userId: 'colleague' }, deps),
        (/** @type {any} */ err) => err.status === 404 && err.code === 'conversation_not_found' && err.expose === true,
    );
    await assertAgentTurnConversation({ conversationId: 'conv-1', agentId: 'agent-a', userId: 'owner' }, deps);
    await assertAgentTurnConversation({ conversationId: null, agentId: 'agent-a', userId: 'colleague' }, deps);
});
