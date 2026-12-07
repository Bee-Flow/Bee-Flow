// @typecheck strict
/**
 * The one-time cleanup of the legacy messages_json copy (./legacyBlobCleanup.mts), against a real Postgres (PGlite
 * behind db.js): a conversation whose stored rows mirror its copy reads from its rows and the copy is emptied; one
 * whose rows do not mirror it is left to the background migration and counted; the copy of a conversation that already
 * reads from its rows is emptied; a second run changes nothing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/agent/legacyBlobCleanup.pg.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pg, close } = require('../../testUtils/pglitePool').usePglitePool();
const { cleanUpLegacyBlobs } = require('./legacyBlobCleanup.mts');
const stores = { direct: require('./directConversations'), agent: require('./agentConversations') };

const USER = 'user-1';
const MESSAGES = [
    { role: 'user', content: 'What is on the agenda?' },
    { role: 'assistant', content: 'The budget review.' },
];

test.before(async () => {
    await require('./initSchema').initDB();
    await require('./conversationMessages').initMessagesTable();
    await pg.query("INSERT INTO agents (id, name, owner_id) VALUES ('agent-1', 'Agent', $1)", [USER]);
});
test.after(close);

/** @param {'direct' | 'agent'} type */
const tableOf = (type) => (type === 'direct' ? 'direct_conversations' : 'agent_conversations');

/**
 * A conversation in the state a full write left it in before the switch to stored rows: its rows, and a readable
 * copy of the same messages in messages_json, flag not set.
 * @param {'direct' | 'agent'} type
 * @param {unknown[]} [blob] the copy, when it should say something else than the rows
 */
async function legacy(type, blob = MESSAGES) {
    const conv = type === 'direct'
        ? await stores.direct.createDirectConversation(USER, 'fast')
        : await stores.agent.createConversation('agent-1', USER);
    if (type === 'direct') await stores.direct.updateDirectConversation(conv.id, MESSAGES, USER);
    else await stores.agent.updateConversation(conv.id, MESSAGES, null, USER);
    await pg.query(`UPDATE ${tableOf(type)} SET messages_migrated = FALSE, messages_json = $1 WHERE id = $2`, [JSON.stringify(blob), conv.id]);
    return /** @type {string} */ (conv.id);
}

/** @param {'direct' | 'agent'} type @param {string} id */
async function parent(type, id) {
    const { rows } = await pg.query(`SELECT messages_migrated, messages_json FROM ${tableOf(type)} WHERE id = $1`, [id]);
    return /** @type {{ messages_migrated: boolean, messages_json: string }} */ (rows[0]);
}

/** Only these conversations are in the tables while a test runs. */
async function clear() {
    await pg.query('DELETE FROM conversation_messages');
    await pg.query('DELETE FROM direct_conversations');
    await pg.query('DELETE FROM agent_conversations');
}

test('a conversation whose rows mirror its copy reads from its rows, and the copy is emptied', async () => {
    await clear();
    const direct = await legacy('direct');
    const agent = await legacy('agent');

    const out = await cleanUpLegacyBlobs();

    assert.strictEqual(out.switched, 2);
    for (const [type, id] of /** @type {const} */ ([['direct', direct], ['agent', agent]])) {
        const row = await parent(type, id);
        assert.strictEqual(row.messages_migrated, true, `${type}: reads from its rows`);
        assert.strictEqual(row.messages_json, '[]', `${type}: the readable copy is gone`);
    }
    const loaded = /** @type {any} */ (await stores.direct.getDirectConversation(direct, USER)).messages;
    assert.deepStrictEqual(loaded.map((/** @type {any} */ m) => m.content), MESSAGES.map((m) => m.content));
    assert.ok(loaded.every((/** @type {any} */ m) => typeof m.id === 'string' && m.id), 'read from the rows, which carry ids');
});

test('a conversation whose rows do not mirror its copy, or that has no rows, is left as it is and counted', async () => {
    await clear();
    const other = [...MESSAGES, { role: 'user', content: 'And the date?' }];
    const differs = await legacy('direct', other);
    const noRows = await stores.direct.createDirectConversation(USER, 'fast');
    await pg.query('UPDATE direct_conversations SET messages_json = $1 WHERE id = $2', [JSON.stringify(MESSAGES), noRows.id]);

    const out = await cleanUpLegacyBlobs();

    assert.strictEqual(out.switched, 0);
    assert.strictEqual(out.notMirrored, 2);
    assert.deepStrictEqual(await parent('direct', differs), { messages_migrated: false, messages_json: JSON.stringify(other) });
    assert.deepStrictEqual(await parent('direct', noRows.id), { messages_migrated: false, messages_json: JSON.stringify(MESSAGES) });
});

test('a copy that is itself sealed is not read and is left to the reader that holds its key', async () => {
    await clear();
    const sealed = JSON.stringify({ _encrypted: 'v2', iv: '00', authTag: '00', data: '00' });
    const id = await legacy('agent');
    await pg.query('UPDATE agent_conversations SET messages_json = $1 WHERE id = $2', [sealed, id]);

    const out = await cleanUpLegacyBlobs();

    assert.strictEqual(out.switched, 0);
    assert.strictEqual(out.unreadable, 1);
    assert.deepStrictEqual(await parent('agent', id), { messages_migrated: false, messages_json: sealed });
});

test('the copy of a conversation that already reads from its rows is emptied', async () => {
    await clear();
    const id = await legacy('direct');
    await pg.query('UPDATE direct_conversations SET messages_migrated = TRUE WHERE id = $1', [id]);

    const out = await cleanUpLegacyBlobs();

    assert.deepStrictEqual(out.blanked, { agent: 0, direct: 1 });
    assert.deepStrictEqual(await parent('direct', id), { messages_migrated: true, messages_json: '[]' });
});

test('every conversation is reached when they span several batches, and a second run changes nothing', async () => {
    await clear();
    const ids = [await legacy('direct'), await legacy('direct'), await legacy('direct')];

    const first = await cleanUpLegacyBlobs({ batchSize: 1 });
    assert.strictEqual(first.switched, 3);
    for (const id of ids) assert.strictEqual((await parent('direct', id)).messages_json, '[]');

    const second = await cleanUpLegacyBlobs({ batchSize: 1 });
    assert.deepStrictEqual(second, { switched: 0, notMirrored: 0, unreadable: 0, blanked: { agent: 0, direct: 0 } });
});

test('the background migration of a conversation without rows switches it to the rows it made, and empties the copy', async () => {
    await clear();
    const conv = await stores.direct.createDirectConversation(USER, 'fast');
    await pg.query('UPDATE direct_conversations SET messages_json = $1 WHERE id = $2', [JSON.stringify(MESSAGES), conv.id]);

    const { migrateConversationIfNeeded } = require('./conversationMessages');
    assert.strictEqual(await migrateConversationIfNeeded(conv.id, 'direct', MESSAGES), true);

    assert.deepStrictEqual(await parent('direct', conv.id), { messages_migrated: true, messages_json: '[]' });
    const loaded = /** @type {any} */ (await stores.direct.getDirectConversation(conv.id, USER)).messages;
    assert.deepStrictEqual(loaded.map((/** @type {any} */ m) => m.content), MESSAGES.map((m) => m.content));
});

test('the background migration of a conversation whose rows say something else than its copy leaves it on its copy', async () => {
    await clear();
    // As many messages as the rows hold, with other text: a row count alone proves nothing.
    const other = [{ role: 'user', content: 'Another question' }, { role: 'assistant', content: 'Another answer.' }];
    const id = await legacy('direct', other);

    const { migrateConversationIfNeeded } = require('./conversationMessages');
    assert.strictEqual(await migrateConversationIfNeeded(id, 'direct', other), false);

    assert.deepStrictEqual(await parent('direct', id), { messages_migrated: false, messages_json: JSON.stringify(other) });
    const loaded = /** @type {any} */ (await stores.direct.getDirectConversation(id, USER)).messages;
    assert.deepStrictEqual(loaded.map((/** @type {any} */ m) => m.content), other.map((m) => m.content), 'a reader still sees the copy');
});
