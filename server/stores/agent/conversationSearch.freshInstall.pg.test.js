// @typecheck strict
/**
 * Chat search on a fresh install: no conversation exists yet, so the message
 * store has not run its schema (the parent tables' messages_migrated flag is
 * added there). Searching must still answer, with nothing found, instead of
 * failing on the missing column.
 *
 * On a real Postgres (PGlite behind db.js, testUtils/pglitePool.js).
 *
 * Run: cd server && node --test stores/agent/conversationSearch.freshInstall.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { close } = require('../../testUtils/pglitePool').usePglitePool();

before(async () => {
    // Only the agent schema: the message store has not been touched yet.
    await require('./initSchema').initDB();
});
after(close);

test('searching direct chats before any conversation exists finds nothing, without an error', async () => {
    const { searchDirectConversations } = require('./directConversations');
    assert.deepStrictEqual(await searchDirectConversations('user-fresh', 'offerte'), []);
});

test('searching agent chats before any conversation exists finds nothing, without an error', async () => {
    const { searchConversations } = require('./agentConversations');
    assert.deepStrictEqual(await searchConversations('user-fresh', 'offerte', {}, undefined), []);
});
