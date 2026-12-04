/**
 * usecases/files/listMyFiles.mts: the files of a person's own chats, as skeleton messages, against a real
 * Postgres (PGlite behind db.js) on the stores' own schema and write paths.
 *
 * Pinned:
 *   - only the person's own direct and agent conversations: never another member's, never one shared into a
 *     project by somebody else, never a conversation of another organisation, never a Cowork run's thread;
 *   - only the stored conversation rows are read: an incognito chat stores none, so nothing of it can be listed;
 *   - the look-back window (DOCUMENTS_CHAT_FILE_WINDOW): the N newest conversations, `more`, and `before` for
 *     the next window;
 *   - the allow-list: no message text, no inline data, no other person's storage key in the answer;
 *   - encryption: a managed organisation's conversations come back opened; zk without the session key is the
 *     423 the client unlocks on, with a key it opens.
 *
 * Run: cd server && node --test usecases/files/listMyFiles.pg.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'my-files-test-master-key-32-bytes!!!';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { pg, close } = require('../../testUtils/pglitePool').usePglitePool();

const ORG_A = 'org-files-a';
const ORG_B = 'org-files-b';
const ANN = 'ann-files';   // org A
const BOB = 'bob-files';   // org A
const CARL = 'carl-files'; // org B

let listMyFiles;
let direct;
let agentConv;
let invalidatePolicyCache;
let projectId = '';

const url = (key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

/** A user message with one upload, and an answer with its next version: what a chat about a file stores. */
function fileChat(owner, tag) {
    return [
        { id: `${tag}-u`, role: 'user', content: `PLAIN TEXT ${tag}`, timestamp: '2026-12-01T09:00:00.000Z',
            attachments: [{ name: `${tag}.docx`, type: 'application/docx', storageKey: `users/${owner}/uploads/${tag}.docx`, url: url(`users/${owner}/uploads/${tag}.docx`),
                extractedText: `EXTRACTED ${tag}`, content: 'data:application/docx;base64,SU5MSU5F' }] },
        { id: `${tag}-a`, role: 'assistant', content: `ANSWER TEXT ${tag}`,
            files: [{ name: `${tag}.docx`, url: url(`users/${owner}/v/${tag}-2.docx`), source: 'office_edit',
                officeOf: { name: `${tag}.docx`, version: 2, storageKey: `users/${owner}/v/${tag}-2.docx` } }] },
    ];
}

const wordsOnly = (tag) => [
    { id: `${tag}-u`, role: 'user', content: 'hello' },
    { id: `${tag}-a`, role: 'assistant', content: 'hi' },
];

/** The steady state of a stored chat: its messages in message rows, the blob emptied (as the first read leaves it), at a set age. */
async function settle(table, id, minutesAgo) {
    await pg.query(`UPDATE ${table} SET messages_migrated = TRUE, messages_json = '[]', updated_at = NOW() - make_interval(mins => $2) WHERE id = $1`, [id, minutesAgo]);
}

async function directChat(owner, messages, minutesAgo) {
    const conv = await direct.createDirectConversation(owner, 'fast');
    await direct.updateDirectConversation(conv.id, messages, owner);
    await settle('direct_conversations', conv.id, minutesAgo);
    return conv.id;
}

async function agentChat(owner, messages, minutesAgo, options = {}) {
    const conv = await agentConv.createNewConversation('agent-files', owner, options);
    await agentConv.updateConversation(conv.id, messages, null, owner);
    await settle('agent_conversations', conv.id, minutesAgo);
    return conv.id;
}

async function setTier(orgId, tier) {
    await pg.query('UPDATE organizations SET encryption_tier = $1 WHERE id = $2', [tier, orgId]);
    invalidatePolicyCache();
}

before(async () => {
    const userStore = require('../../stores/userStore');
    await userStore.initDB();
    for (const [id, name] of [[ORG_A, 'Org A'], [ORG_B, 'Org B']]) await userStore.createOrganization({ id, name }, { autoGrantTrial: false });
    for (const [id, org] of [[ANN, ORG_A], [BOB, ORG_A], [CARL, ORG_B]]) {
        await userStore.createUser({ id, username: id, email: `${id}@files.test`, organizationId: org, role: 'user', passwordHash: 'x' });
    }
    for (const mod of ['../../stores/agent/initSchema', '../../stores/agent/conversationMessages']) await require(mod).initDB();
    await pg.query("INSERT INTO agents (id, name, owner_id) VALUES ('agent-files', 'Agent', $1)", [ANN]);
    const projectStore = require('../../stores/projectStore');
    projectId = (await projectStore.createProject({ name: 'Shared work', ownerId: BOB, organizationId: ORG_A })).id;
    direct = require('../../stores/agent/directConversations');
    agentConv = require('../../stores/agent/agentConversations');
    ({ invalidatePolicyCache } = require('../../stores/encryptionPolicy'));
    ({ listMyFiles } = require('./listMyFiles.mts'));
});
after(close);

beforeEach(async () => {
    delete process.env.DOCUMENTS_CHAT_FILE_WINDOW;
    await pg.query('DELETE FROM conversation_messages');
    await pg.query('DELETE FROM direct_conversations');
    await pg.query('DELETE FROM agent_conversations');
    await setTier(ORG_A, 'none');
});

test('only my own direct and agent conversations with files, newest first, as skeletons', async () => {
    const mine = await directChat(ANN, fileChat(ANN, 'Quote'), 1);
    await directChat(ANN, wordsOnly('w'), 2);
    const withAgent = await agentChat(ANN, fileChat(ANN, 'Plan'), 3);
    await pg.query('UPDATE agent_conversations SET project_id = $1 WHERE id = $2', [projectId, withAgent]);
    await agentChat(ANN, fileChat(ANN, 'Run'), 4, { origin: 'cowork' });
    await directChat(BOB, fileChat(BOB, 'Bobs'), 0);
    const shared = await directChat(BOB, fileChat(BOB, 'Team'), 0);
    await pg.query("UPDATE direct_conversations SET project_id = $1, shared_scope = 'project' WHERE id = $2", [projectId, shared]);

    const out = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    assert.deepEqual(out.conversations.map((c) => [c.id, c.kind]), [[mine, 'direct'], [withAgent, 'agent']]);
    const [first, second] = out.conversations;
    assert.equal(first.title, 'New Chat');
    assert.equal(first.projectId, null);
    assert.equal(first.agentId, undefined);
    assert.ok(!Number.isNaN(Date.parse(first.updatedAt)));
    assert.equal(second.agentId, 'agent-files');
    assert.equal(second.projectId, projectId);
    assert.deepEqual(first.messages, [
        { role: 'user', timestamp: '2026-12-01T09:00:00.000Z', attachments: [{ name: 'Quote.docx', type: 'application/docx', url: url(`users/${ANN}/uploads/Quote.docx`), storageKey: `users/${ANN}/uploads/Quote.docx` }] },
        { role: 'assistant', timestamp: first.messages[1].timestamp, files: [{ name: 'Quote.docx', url: url(`users/${ANN}/v/Quote-2.docx`), source: 'office_edit', officeOf: { name: 'Quote.docx', version: 2, storageKey: `users/${ANN}/v/Quote-2.docx` } }] },
    ]);
    assert.deepEqual({ window: out.window, more: out.more, before: out.before }, { window: 100, more: false, before: null });
});

test('a member of another organisation sees nothing of org B, and org B sees nothing of org A', async () => {
    await directChat(CARL, fileChat(CARL, 'OrgB'), 1);
    await directChat(ANN, fileChat(ANN, 'OrgA'), 1);
    const ann = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    const carl = await listMyFiles({ userId: CARL, encryptionKey: null, before: null });
    assert.ok(!JSON.stringify(ann).includes('OrgB'));
    assert.ok(!JSON.stringify(carl).includes('OrgA'));
    assert.equal(carl.conversations.length, 1);
});

test('an incognito chat stores no conversation row, and the list reads nothing but stored conversation rows', async () => {
    await directChat(ANN, fileChat(ANN, 'Kept'), 1);
    const tables = new Set();
    const db = require('../../db');
    const deps = {
        getAll: async (sql, params) => {
            for (const t of ['direct_conversations', 'agent_conversations', 'conversation_messages', 'usage', 'chat_draft', 'image_assets']) if (sql.includes(t)) tables.add(t);
            return db.getAll(sql, params);
        },
    };
    const out = await listMyFiles({ userId: ANN, encryptionKey: null, before: null }, deps);
    assert.equal(out.conversations.length, 1);
    assert.deepEqual([...tables].sort(), ['agent_conversations', 'conversation_messages', 'direct_conversations']);
});

test('the window reads the N newest conversations; more and before lead to the next ones', async () => {
    process.env.DOCUMENTS_CHAT_FILE_WINDOW = '2';
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push(await directChat(ANN, i === 1 ? wordsOnly(`w${i}`) : fileChat(ANN, `F${i}`), i * 10));
    const one = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    assert.equal(one.window, 2);
    assert.equal(one.more, true);
    assert.deepEqual(one.conversations.map((c) => c.id), [ids[0]], 'the second newest was read but carries no file');
    assert.ok(one.before && !Number.isNaN(Date.parse(one.before)));
    const two = await listMyFiles({ userId: ANN, encryptionKey: null, before: one.before });
    assert.deepEqual(two.conversations.map((c) => c.id), [ids[2], ids[3]]);
    assert.equal(two.more, true);
    const three = await listMyFiles({ userId: ANN, encryptionKey: null, before: two.before });
    assert.deepEqual(three.conversations.map((c) => c.id), [ids[4]]);
    assert.deepEqual({ more: three.more, before: three.before }, { more: false, before: null });

    process.env.DOCUMENTS_CHAT_FILE_WINDOW = '0';
    const all = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    assert.equal(all.window, 0);
    assert.equal(all.conversations.length, 4);
    assert.equal(all.more, false);
});

test('the answer carries no message text, no inline data and no other person\'s storage key', async () => {
    const messages = fileChat(ANN, 'Mixed');
    messages[0].attachments.push({ name: 'borrowed.pdf', storageKey: `users/${BOB}/uploads/b.pdf`, url: url(`users/${BOB}/uploads/b.pdf`) });
    messages[0].attachments.push({ name: 'pic.png', type: 'image/png', content: 'data:image/png;base64,UElDVFVSRQ==' });
    messages[1].images = [{ url: url(`users/${BOB}/img/x.png`), filename: 'x.png' }, { data: 'UElDVFVSRQ==', mimeType: 'image/png' }];
    messages[1].selection = { text: 'SELECTED WORDS' };
    messages[1].toolCalls = [{ name: 'office_edit', output: 'TOOL OUTPUT' }];
    await directChat(ANN, messages, 1);
    // A legacy conversation that was never moved into message rows: its blob is read the same way.
    await pg.query(`INSERT INTO direct_conversations (id, user_id, title, messages_json, messages_migrated, updated_at)
        VALUES ('legacy-files', $1, 'Old chat', $2, FALSE, NOW() - INTERVAL '1 day')`, [ANN, JSON.stringify(fileChat(ANN, 'Legacy'))]);

    const out = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    const json = JSON.stringify(out);
    for (const leak of ['PLAIN TEXT', 'ANSWER TEXT', 'EXTRACTED', 'data:', 'SU5MSU5F', 'UElDVFVSRQ', 'SELECTED WORDS', 'TOOL OUTPUT', `users/${BOB}/`]) {
        assert.ok(!json.includes(leak), `${leak} is not in the answer`);
    }
    assert.deepEqual(out.conversations.map((c) => c.title), ['New Chat', 'Old chat']);
    assert.deepEqual(out.conversations[0].messages[0].attachments.map((a) => a.name), ['Mixed.docx', 'borrowed.pdf', 'pic.png']);
    assert.equal(out.conversations[0].messages[1].images, undefined, 'no picture without an own address');
    assert.equal(out.conversations[1].messages[0].attachments[0].storageKey, `users/${ANN}/uploads/Legacy.docx`);
});

test('managed encryption: the stored rows are sealed, the list opens them', async () => {
    await setTier(ORG_A, 'managed');
    const id = await directChat(ANN, fileChat(ANN, 'Sealed'), 1);
    await direct.updateDirectConversationTitle(id, 'Offer for the client', ANN);
    const { rows } = await pg.query('SELECT meta_json FROM conversation_messages WHERE conversation_id = $1', [id]);
    assert.ok(rows.length && rows.every((r) => !r.meta_json.includes('Sealed.docx')), 'the message meta is sealed in the database');
    const { rows: [conv] } = await pg.query('SELECT title FROM direct_conversations WHERE id = $1', [id]);
    assert.ok(!conv.title.includes('Offer'), 'the title is sealed in the database');

    const out = await listMyFiles({ userId: ANN, encryptionKey: null, before: null });
    assert.equal(out.conversations[0].title, 'Offer for the client');
    assert.equal(out.conversations[0].messages[0].attachments[0].name, 'Sealed.docx');
    assert.equal(out.conversations[0].messages[1].files[0].officeOf.version, 2);
});

test('zk without the session key is the 423 the client unlocks on; with the key the list opens', async () => {
    await directChat(ANN, fileChat(ANN, 'Locked'), 1);
    await setTier(ORG_A, 'zk');
    await assert.rejects(listMyFiles({ userId: ANN, encryptionKey: null, before: null }), (err) => {
        assert.equal(err.status, 423);
        assert.equal(err.code, 'document_encryption_key_unavailable');
        return true;
    });
    const out = await listMyFiles({ userId: ANN, encryptionKey: crypto.randomBytes(32).toString('base64'), before: null });
    assert.equal(out.conversations[0].messages[0].attachments[0].name, 'Locked.docx');
});
