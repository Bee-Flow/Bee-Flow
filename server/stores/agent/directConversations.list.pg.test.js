// @typecheck strict
/**
 * The direct-conversation list against a real Postgres (PGlite behind db.js):
 * a turn creates its conversation before the answer exists, so a first turn that
 * failed or was left leaves a row with nothing in it. The list skips it; the row
 * itself stays readable for the session that still holds its id.
 *
 * Run: cd server && node --test stores/agent/directConversations.list.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePglitePool } = require('../../testUtils/pglitePool');

const { close } = usePglitePool();
const { initDB } = require('./initSchema');
const directConversations = require('./directConversations');
const { updateDirectConversation } = directConversations;

const USER = 'user-1';

before(async () => { await initDB(); });
after(close);

test('a conversation that stored no message is not listed, one with a message is', async () => {
    const empty = await directConversations.createDirectConversation(USER, 'fast');
    const answered = await directConversations.createDirectConversation(USER, 'fast');
    await updateDirectConversation(answered.id, [
        { id: `${answered.id}:u`, role: 'user', content: 'hello' },
        { id: `${answered.id}:a`, role: 'assistant', content: 'hi' },
    ], USER);

    const ids = (await directConversations.listDirectConversations(USER)).map(c => c.id);
    assert.ok(ids.includes(answered.id), 'the answered chat is listed');
    assert.ok(!ids.includes(empty.id), 'the empty row is not');
    assert.ok(await directConversations.getDirectConversation(empty.id, USER), 'but it can still be opened by id');
});
