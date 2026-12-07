// @typecheck strict
/**
 * A card the AI showed (an answer's `a2ui` list: show_ui, show_list, show_forecast, ...) is there again when the
 * conversation is opened again, in direct chat and in agent chat. Against a real Postgres (PGlite behind db.js).
 *
 * The chat draws a surface under the answer whose id created it (agent-hub components/chat/a2ui/conversation.ts,
 * placesOf): a loaded answer without an id shows no card. A full write of a conversation (the first turn of a new
 * direct chat, an edit, a retry) put the rows into conversation_messages but left the conversation reading from
 * its legacy messages_json blob, whose messages carry no id, so the card was gone after switching chats.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/agent/cardsAfterReload.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { initDB } = require('./initSchema');
const directConversations = require('./directConversations');
const agentConversations = require('./agentConversations');
const { saveConversationTurn, placeDirectConversationTurn } = require('./conversationTurns');
const { historyAnchorId } = require('../../core/conversation/historyMerge');

const USER = 'user-1';
const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const card = (/** @type {string} */ surfaceId) => [
    { version: '1.0', createSurface: { surfaceId, catalogId: CATALOG } },
    { version: '1.0', updateComponents: { surfaceId, components: [{ id: 'root', component: 'Text', text: 'Haarlem: 9 °C' }] } },
];

/** A turn's rows as the chat builds them: no ids yet. @param {string} q @param {string} surfaceId */
const turnRows = (q, surfaceId) => [
    { role: 'user', content: q, timestamp: '2026-12-07T16:00:00.000Z' },
    { role: 'assistant', content: 'Here is the forecast.', timestamp: '2026-12-07T16:00:05.000Z', a2ui: card(surfaceId) },
];

/** The answers of a loaded conversation, as the chat folds them. @param {Array<Record<string, unknown>>} messages */
function answersWithCards(messages) {
    return messages.filter((m) => m.role === 'assistant' && Array.isArray(m.a2ui) && m.a2ui.length > 0);
}

/** @param {Array<Record<string, unknown>>} messages @param {string[]} surfaceIds */
function assertCardsDrawable(messages, surfaceIds) {
    for (const m of messages) assert.ok(typeof m.id === 'string' && m.id, `every loaded message has an id (${m.role}: ${m.content})`);
    const answers = answersWithCards(messages);
    assert.deepStrictEqual(answers.map((a) => /** @type {any[]} */ (a.a2ui)[0].createSurface.surfaceId), surfaceIds);
}

before(async () => {
    await initDB();
    await pg.query("INSERT INTO agents (id, name, owner_id) VALUES ('agent-1', 'Agent', $1)", [USER]);
    await pg.query("INSERT INTO projects (id, name, owner_id) VALUES ('project-1', 'Project', $1)", [USER]);
});
after(close);

test('direct chat: the card of the first answer of a new chat is there when the chat is opened again', async () => {
    const conv = await directConversations.createDirectConversation(USER, 'fast');
    // The first turn of a new chat has no stored message to anchor on, so it writes the whole conversation.
    await directConversations.updateDirectConversation(conv.id, turnRows('Weather in Haarlem?', 'forecast_1'), USER);

    const loaded = await directConversations.getDirectConversation(conv.id, USER);
    assertCardsDrawable(/** @type {any} */ (loaded).messages, ['forecast_1']);
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM direct_conversations WHERE id = $1', [conv.id]);
    assert.strictEqual(rows[0].messages_migrated, true, 'the conversation reads from its rows');
    assert.strictEqual(rows[0].messages_json, '[]', 'no plaintext copy of the conversation beside its rows');
});

test('direct chat: a second turn is placed after the first, and both cards are there after a reload', async () => {
    const conv = await directConversations.createDirectConversation(USER, 'fast');
    await directConversations.updateDirectConversation(conv.id, turnRows('Weather in Haarlem?', 'forecast_1'), USER);
    const history = /** @type {any} */ (await directConversations.getDirectConversation(conv.id, USER, { restore: false })).messages;
    const anchorId = historyAnchorId(history);
    assert.ok(anchorId, 'the next turn has a stored message to anchor on');
    const placed = await placeDirectConversationTurn(conv.id, { rows: turnRows('And Leiden?', 'forecast_2'), anchorId }, USER);
    assert.strictEqual(placed, true);
    assertCardsDrawable(/** @type {any} */ (await directConversations.getDirectConversation(conv.id, USER)).messages, ['forecast_1', 'forecast_2']);
});

test('direct chat: a conversation still on its blob is switched over by its next full write', async () => {
    const conv = await directConversations.createDirectConversation(USER, 'fast');
    // Written before this fix: the rows and the blob, flag never set.
    await pg.query('UPDATE direct_conversations SET messages_json = $1 WHERE id = $2', [JSON.stringify(turnRows('Old question', 'list_1')), conv.id]);
    await directConversations.updateDirectConversation(conv.id, [...turnRows('Old question', 'list_1'), ...turnRows('News?', 'list_2')], USER);
    assertCardsDrawable(/** @type {any} */ (await directConversations.getDirectConversation(conv.id, USER)).messages, ['list_1', 'list_2']);
});

test('agent chat: a card is there after a turn, and after an edit rewrote the conversation', async () => {
    const conv = await agentConversations.createConversation('agent-1', USER);
    await saveConversationTurn(conv.id, { rows: turnRows('Weather?', 'forecast_1'), anchorId: null }, null, USER);
    assertCardsDrawable(/** @type {any} */ (await agentConversations.getConversationById(conv.id)).messages, ['forecast_1']);

    const edited = await agentConversations.createConversation('agent-1', USER);
    await agentConversations.updateConversation(edited.id, turnRows('News?', 'list_1'), null, USER);
    assertCardsDrawable(/** @type {any} */ (await agentConversations.getConversationById(edited.id)).messages, ['list_1']);
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM agent_conversations WHERE id = $1', [edited.id]);
    assert.strictEqual(rows[0].messages_migrated, true, 'the conversation reads from its rows');
    assert.strictEqual(rows[0].messages_json, '[]', 'no plaintext copy of the conversation beside its rows');
});

test('direct chat: a chat shared into a project before its first turn shows its card when it is opened again', async () => {
    const conv = await directConversations.createDirectConversation(USER, 'fast');
    await pg.query("UPDATE direct_conversations SET shared_scope = 'project', project_id = 'project-1' WHERE id = $1", [conv.id]);
    // A shared thread appends what is new instead of replacing; its first turn is the whole conversation.
    await directConversations.updateDirectConversation(conv.id, turnRows('Weather in Haarlem?', 'forecast_1'), USER);

    assertCardsDrawable(/** @type {any} */ (await directConversations.getDirectConversation(conv.id, USER)).messages, ['forecast_1']);
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM direct_conversations WHERE id = $1', [conv.id]);
    assert.strictEqual(rows[0].messages_migrated, true, 'the conversation reads from its rows');
    assert.strictEqual(rows[0].messages_json, '[]', 'no plaintext copy of the conversation beside its rows');
});

test('agent chat: a chat shared into a project before its first turn shows its card when it is opened again', async () => {
    const conv = await agentConversations.createConversation('agent-1', USER);
    await pg.query("UPDATE agent_conversations SET shared_scope = 'project', project_id = 'project-1' WHERE id = $1", [conv.id]);
    await agentConversations.updateConversation(conv.id, turnRows('News?', 'list_1'), null, USER);

    assertCardsDrawable(/** @type {any} */ (await agentConversations.getConversationById(conv.id)).messages, ['list_1']);
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM agent_conversations WHERE id = $1', [conv.id]);
    assert.strictEqual(rows[0].messages_migrated, true, 'the conversation reads from its rows');
});

/**
 * A conversation last written in full before the switch to rows: its rows mirror its blob, but the flag was never
 * set. @param {'direct' | 'agent'} type
 */
async function writtenBeforeTheSwitch(type) {
    const table = type === 'direct' ? 'direct_conversations' : 'agent_conversations';
    const conv = type === 'direct'
        ? await directConversations.createDirectConversation(USER, 'fast')
        : await agentConversations.createConversation('agent-1', USER);
    const messages = [...turnRows('Weather?', 'forecast_1'), ...turnRows('News?', 'list_1')];
    if (type === 'direct') await directConversations.updateDirectConversation(conv.id, messages, USER);
    else await agentConversations.updateConversation(conv.id, messages, null, USER);
    await pg.query(`UPDATE ${table} SET messages_migrated = FALSE, messages_json = $1 WHERE id = $2`, [JSON.stringify(messages), conv.id]);
    return conv.id;
}

test('direct chat: an old conversation whose rows mirror its blob shows its cards on the FIRST open', async () => {
    const id = await writtenBeforeTheSwitch('direct');
    assertCardsDrawable(/** @type {any} */ (await directConversations.getDirectConversation(id, USER)).messages, ['forecast_1', 'list_1']);
    const { rows } = await pg.query('SELECT messages_migrated, messages_json FROM direct_conversations WHERE id = $1', [id]);
    assert.strictEqual(rows[0].messages_migrated, true, 'the read switched it to its rows');
    assert.strictEqual(rows[0].messages_json, '[]', 'and dropped the plaintext copy');
});

test('agent chat: an old conversation whose rows mirror its blob shows its cards on the FIRST open', async () => {
    const id = await writtenBeforeTheSwitch('agent');
    assertCardsDrawable(/** @type {any} */ (await agentConversations.getConversationById(id)).messages, ['forecast_1', 'list_1']);
});

test('an old conversation whose rows do NOT mirror its blob is read from the blob, untouched', async () => {
    const id = await writtenBeforeTheSwitch('direct');
    const blob = [...turnRows('Weather?', 'forecast_1'), ...turnRows('News?', 'list_1'), ...turnRows('More?', 'list_2')];
    await pg.query('UPDATE direct_conversations SET messages_json = $1 WHERE id = $2', [JSON.stringify(blob), id]);
    const loaded = /** @type {any} */ (await directConversations.getDirectConversation(id, USER)).messages;
    assert.strictEqual(loaded.length, 6, 'the blob is what a reader sees');
});

for (const type of /** @type {const} */ (['direct', 'agent'])) {
    test(`${type} chat: a shared chat still on its copy whose rows mirror a write with nothing new reads from its rows, no copy is written`, async () => {
        const id = await writtenBeforeTheSwitch(type);
        const table = type === 'direct' ? 'direct_conversations' : 'agent_conversations';
        await pg.query(`UPDATE ${table} SET shared_scope = 'project', project_id = 'project-1' WHERE id = $1`, [id]);
        const messages = [...turnRows('Weather?', 'forecast_1'), ...turnRows('News?', 'list_1')];
        // The same messages again (a write that only carries new meta, a second save of a turn): nothing is appended.
        if (type === 'direct') await directConversations.updateDirectConversation(id, messages, USER);
        else await agentConversations.updateConversation(id, messages, null, USER);

        const { rows } = await pg.query(`SELECT messages_migrated, messages_json FROM ${table} WHERE id = $1`, [id]);
        assert.strictEqual(rows[0].messages_migrated, true, 'the conversation reads from its rows');
        assert.strictEqual(rows[0].messages_json, '[]', 'no plaintext copy of the conversation beside its rows');
    });

    test(`${type} chat: a write whose rows could not be stored fails, and does not put the conversation into the copy`, async () => {
        const conv = type === 'direct'
            ? await directConversations.createDirectConversation(USER, 'fast')
            : await agentConversations.createConversation('agent-1', USER);
        const table = type === 'direct' ? 'direct_conversations' : 'agent_conversations';
        const convMessages = require('./conversationMessages');
        const replace = convMessages.replaceMessages;
        convMessages.replaceMessages = async () => { throw new Error('rows not stored'); };
        try {
            // The caller learns the turn was not saved, instead of reporting a saved answer that is gone on reload.
            await assert.rejects(type === 'direct'
                ? directConversations.updateDirectConversation(conv.id, turnRows('Private question', 'x'), USER)
                : agentConversations.updateConversation(conv.id, turnRows('Private question', 'x'), null, USER), /rows not stored/);
        } finally {
            convMessages.replaceMessages = replace;
        }
        const { rows } = await pg.query(`SELECT messages_json FROM ${table} WHERE id = $1`, [conv.id]);
        assert.ok(!String(rows[0].messages_json).includes('Private question'), 'the messages are not written into the copy');
    });

    test(`${type} chat: a shared chat still on its copy whose rows do not mirror a write with nothing new keeps its copy as it was`, async () => {
        const id = await writtenBeforeTheSwitch(type);
        const table = type === 'direct' ? 'direct_conversations' : 'agent_conversations';
        await pg.query(`UPDATE ${table} SET shared_scope = 'project', project_id = 'project-1' WHERE id = $1`, [id]);
        const { rows: before } = await pg.query(`SELECT messages_json FROM ${table} WHERE id = $1`, [id]);
        // As many messages as the thread stores, saying something else: nothing is appended, and the stored rows
        // stay the thread's source of truth.
        const messages = [...turnRows('Private question', 'x'), ...turnRows('Another private question', 'y')];
        if (type === 'direct') await directConversations.updateDirectConversation(id, messages, USER);
        else await agentConversations.updateConversation(id, messages, null, USER);

        const { rows } = await pg.query(`SELECT messages_migrated, messages_json FROM ${table} WHERE id = $1`, [id]);
        assert.strictEqual(rows[0].messages_json, before[0].messages_json, 'the messages are not written into the copy');
        assert.strictEqual(rows[0].messages_migrated, false);
    });
}
