/**
 * A conversation's files in storage go with it: the message store records the objects its messages point at,
 * every conversation delete queues them in its own transaction, and the sweeper (jobs/conversationFileSweep.mts)
 * deletes the objects nothing else refers to. Against a real Postgres (PGlite behind the real db.js) and a
 * storage double that holds the objects.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/agent/conversationFiles.pg.test.js
 */

'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { initDB } = require('./initSchema');
const convMessages = require('./conversationMessages');
const { deleteDirectConversation } = require('./directConversations');
const { clearConversation, deleteConversationById } = require('./agentConversations');
const { deleteAgentConversations } = require('./agentConversationsDelete.mts');
const { eraseConversations } = require('../user/contentErasure');
const imageAssets = require('../imageAssets.mts');
const sweep = require('../../jobs/conversationFileSweep.mts');

const proxy = (key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

/** The objects in storage, and every call that reached it. */
const objects = new Set();
const calls = [];
/** Keys whose delete fails once with this error code. */
const failOnce = new Map();
const storage = {
    getStatus: () => ({ mode: 's3' }),
    async deleteFile(key) {
        calls.push(key);
        if (failOnce.has(key)) {
            const err = new Error(`could not delete ${key}`);
            err.code = failOnce.get(key);
            failOnce.delete(key);
            throw err;
        }
        objects.delete(key);
    },
};
const logged = [];
const log = { info: (m) => logged.push(m), warn: (m, ...rest) => logged.push([m, ...rest].join(' ')) };

async function runSweep() {
    sweep._setDeps({
        pool: null,
        withNamedLock: async (_pool, _name, fn) => ({ ran: true, value: await fn({ query: (sql, params) => pg.query(sql, params) }) }),
        storage, log, batchSize: () => 2,
    });
    return sweep.runOnce();
}

const queued = async () => (await pg.query('SELECT storage_key FROM storage_object_deletions ORDER BY storage_key')).rows.map((r) => r.storage_key);
const filesOf = async (conversationId) => (await pg.query('SELECT storage_key FROM conversation_files WHERE conversation_id = $1 ORDER BY storage_key', [conversationId])).rows.map((r) => r.storage_key);

/** Keys of `user`'s own chat files, stored. */
function stored(user, ...names) {
    const keys = names.map((n) => `users/${user}/${n}`);
    for (const k of keys) objects.add(k);
    return keys;
}

before(async () => {
    await initDB();
    await convMessages.initDB();
    await imageAssets.initDB();
    // A knowledge-base document that keeps an original of its own (stores/kb/schema.js), as far as this test needs it.
    await pg.exec('CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, original_storage_key TEXT)');
});
after(async () => { sweep._setDeps(null); await close(); });
beforeEach(async () => {
    objects.clear();
    calls.length = 0;
    failOnce.clear();
    logged.length = 0;
    await pg.exec('DELETE FROM storage_object_deletions; DELETE FROM conversation_files; DELETE FROM image_assets; DELETE FROM documents;');
});

async function directConversation(id, userId) {
    await pg.query('INSERT INTO direct_conversations (id, user_id) VALUES ($1, $2)', [id, userId]);
}

test('a deleted conversation: its upload, extracted text, image, built file and registered image go; a shared upload, a knowledge-base original and somebody else\'s key stay', async () => {
    const [upload, extraction, image, built, registered, shared, kbOriginal] = stored('u1',
        'uploads/upload_1_a.pdf', 'extractions/extract_1.txt', 'images/img_1.png', 'documents/1_report.docx',
        'images/gen_1.png', 'uploads/upload_2_shared.pdf', 'uploads/upload_3_kb.pdf');
    const [foreign] = stored('u2', 'uploads/upload_9_other.pdf');
    await directConversation('dc-a', 'u1');
    await directConversation('dc-b', 'u1');
    await convMessages.replaceMessages('dc-a', 'direct', [
        { role: 'user', content: 'read these', attachments: [
            { name: 'a.pdf', type: 'application/pdf', url: proxy(upload), extractionKey: extraction },
            { name: 'shared.pdf', type: 'application/pdf', url: proxy(shared) },
            { name: 'kb.pdf', type: 'application/pdf', url: proxy(kbOriginal) },
            // A key a client put in for another person's object: recorded, never queued (u2 never wrote here).
            { name: 'other.pdf', type: 'application/pdf', storageKey: foreign },
        ] },
        { role: 'assistant', content: 'done', images: [{ url: proxy(image), storageKey: image, mimeType: 'image/png' }],
            files: [{ kind: 'word', name: 'report.docx', url: proxy(built) }] },
    ]);
    await convMessages.appendMessages('dc-b', 'direct', [{ role: 'user', content: 'again', attachments: [{ name: 'shared.pdf', url: proxy(shared) }] }]);
    await imageAssets.imageAssetStore().register({ userId: 'u1', conversationId: 'dc-a', origin: 'generated', storageKey: registered, mimeType: 'image/png' });
    await pg.query(`INSERT INTO documents (id, original_storage_key) VALUES ('kb-doc', $1)`, [kbOriginal]);

    assert.deepEqual(await filesOf('dc-a'), [built, extraction, image, foreign, kbOriginal, upload, shared].sort());

    assert.equal(await deleteDirectConversation('dc-a', 'u1'), true);
    // The delete itself made no call to storage; it queued the conversation's own keys.
    assert.deepEqual(calls, []);
    assert.deepEqual(await queued(), [built, extraction, registered, image, kbOriginal, upload, shared].sort());
    assert.deepEqual(await filesOf('dc-a'), []);

    const counts = await runSweep();
    assert.deepEqual(counts, { deleted: 5, kept: 2, failed: 0 });
    assert.deepEqual([...objects].sort(), [foreign, kbOriginal, shared].sort());
    assert.deepEqual(await queued(), []);
    assert.equal((await pg.query('SELECT COUNT(*)::int AS n FROM image_assets')).rows[0].n, 0);
    // The log counts; it never names a file.
    assert.ok(logged.length > 0 && logged.every((line) => !String(line).includes('upload_') && !String(line).includes('report')));

    // The shared upload goes with the last conversation that held it.
    await deleteDirectConversation('dc-b', 'u1');
    await runSweep();
    assert.deepEqual([...objects].sort(), [foreign, kbOriginal].sort());
});

test('a failed delete stays queued with its error class and a back-off, and goes on a later pass', async () => {
    const [a, b] = stored('u3', 'uploads/upload_1_a.pdf', 'uploads/upload_2_b.pdf');
    await directConversation('dc-f', 'u3');
    await convMessages.replaceMessages('dc-f', 'direct', [{ role: 'user', content: 'x', attachments: [{ name: 'a', url: proxy(a) }, { name: 'b', url: proxy(b) }] }]);
    await deleteDirectConversation('dc-f', 'u3');
    failOnce.set(a, 'ECONNRESET');

    assert.deepEqual(await runSweep(), { deleted: 1, kept: 0, failed: 1 });
    assert.deepEqual([...objects], [a]);
    const row = (await pg.query('SELECT attempts, last_error, next_attempt_at > NOW() AS later FROM storage_object_deletions WHERE storage_key = $1', [a])).rows[0];
    assert.deepEqual(row, { attempts: 1, last_error: 'ECONNRESET', later: true });
    assert.ok(logged.some((l) => String(l).includes('1 object delete(s) failed')));
    assert.ok(logged.every((l) => !String(l).includes('upload_')));

    // Not due yet: nothing is tried.
    calls.length = 0;
    await runSweep();
    assert.deepEqual(calls, []);
    await pg.query('UPDATE storage_object_deletions SET next_attempt_at = NOW()');
    await runSweep();
    assert.deepEqual([...objects], []);
    assert.deepEqual(await queued(), []);
});

test('the sweep waits while object storage is down', async () => {
    const [a] = stored('u4', 'uploads/upload_1_a.pdf');
    await directConversation('dc-w', 'u4');
    await convMessages.replaceMessages('dc-w', 'direct', [{ role: 'user', content: 'x', attachments: [{ name: 'a', url: proxy(a) }] }]);
    await deleteDirectConversation('dc-w', 'u4');
    sweep._setDeps({ storage: { getStatus: () => ({ mode: null }), deleteFile: storage.deleteFile }, log });
    assert.equal(await sweep.runOnce(), null);
    assert.deepEqual(await queued(), [a]);
});

test('agent chats: one conversation, all of a person\'s with an agent, and an agent\'s (organisation delete) queue their files', async () => {
    await pg.query(`INSERT INTO agents (id, name, owner_id) VALUES ('ag-1', 'A', 'owner')`);
    const keys = stored('u5', 'uploads/upload_1.png', 'uploads/upload_2.png', 'uploads/upload_3.png');
    for (const [i, key] of keys.entries()) {
        await pg.query('INSERT INTO agent_conversations (id, agent_id, user_id) VALUES ($1, $2, $3)', [`ac-${i}`, 'ag-1', 'u5']);
        await convMessages.appendMessages(`ac-${i}`, 'agent', [{ role: 'user', content: 'x', attachments: [{ name: 'p.png', type: 'image/png', storageKey: key }] }]);
    }
    await deleteConversationById('ac-0');
    assert.deepEqual(await queued(), [keys[0]]);
    await clearConversation('ag-1', 'u5');
    assert.deepEqual(await queued(), keys);
    await pg.query('DELETE FROM storage_object_deletions');

    const [k4] = stored('u5', 'uploads/upload_4.png');
    await pg.query(`INSERT INTO agent_conversations (id, agent_id, user_id) VALUES ('ac-9', 'ag-1', 'u5')`);
    await convMessages.appendMessages('ac-9', 'agent', [{ role: 'user', content: 'x', attachments: [{ name: 'p.png', storageKey: k4 }] }]);
    const { run } = require('../../db');
    await deleteAgentConversations(run, 'ag-1');
    assert.deepEqual(await queued(), [k4]);
    await runSweep();
    assert.equal(objects.has(k4), false);
});

test('account erasure queues the files of the person\'s conversations, also those under a colleague\'s prefix in a shared thread', async () => {
    const [own] = stored('u6', 'images/img_1.png');
    const [colleague] = stored('u7', 'uploads/upload_1.pdf');
    await directConversation('dc-e', 'u6');
    await convMessages.appendMessages('dc-e', 'direct', [
        { role: 'assistant', content: 'here', images: [{ url: proxy(own), storageKey: own }] },
        { role: 'user', content: 'mine', authorUserId: 'u7', attachments: [{ name: 'c.pdf', url: proxy(colleague) }] },
    ]);
    const steps = [];
    await eraseConversations('u6', async (name, fn) => { steps.push(name); await fn(); });
    assert.deepEqual(steps, ['conversations']);
    assert.deepEqual(await queued(), [own, colleague].sort());
    assert.equal((await pg.query(`SELECT COUNT(*)::int AS n FROM direct_conversations WHERE id = 'dc-e'`)).rows[0].n, 0);
    await runSweep();
    assert.deepEqual([...objects], []);
});

test('a bulk delete queues in one statement per table and calls storage only from the sweep, in batches', async () => {
    await pg.query(`INSERT INTO agents (id, name, owner_id) VALUES ('ag-bulk', 'B', 'owner')`);
    const keys = [];
    for (let i = 0; i < 7; i++) {
        const [key] = stored('u8', `uploads/upload_${i}.pdf`);
        keys.push(key);
        await pg.query('INSERT INTO agent_conversations (id, agent_id, user_id) VALUES ($1, $2, $3)', [`acb-${i}`, 'ag-bulk', 'u8']);
        await convMessages.appendMessages(`acb-${i}`, 'agent', [{ role: 'user', content: 'x', attachments: [{ name: 'f.pdf', url: proxy(key) }] }]);
    }
    await clearConversation('ag-bulk', 'u8');
    assert.deepEqual(calls, []);
    assert.equal((await queued()).length, 7);
    // Batches of two (the batch size this test sets), one pass works them all.
    assert.deepEqual(await runSweep(), { deleted: 7, kept: 0, failed: 0 });
    assert.deepEqual([...objects], []);
});

test('a file recorded after its message was stored (a late image upload, a video) goes with its conversation; none is recorded for a conversation that is gone', async () => {
    const { recordFileOfConversation } = require('./conversationFiles.mts');
    const run = (sql, params) => pg.query(sql, params);
    const [late, video, orphan] = stored('u9', 'images/img_late.png', 'videos/video_1.mp4', 'images/img_gone.png');
    await directConversation('dc-late', 'u9');
    await recordFileOfConversation(run, 'dc-late', late);
    await recordFileOfConversation(run, 'dc-late', proxy(video));
    await recordFileOfConversation(run, 'dc-missing', orphan);
    assert.deepStrictEqual(await filesOf('dc-late'), [late, video].sort());
    assert.deepStrictEqual(await filesOf('dc-missing'), []);
    await deleteDirectConversation('dc-late', 'u9');
    await runSweep();
    assert.deepStrictEqual([...objects], [orphan]);
});

test('the object of a card a turn replaced is queued after a grace; the sweep keeps it when a stored message names it, and deletes it otherwise', async () => {
    const { recordGeneratedFile } = require('../../core/agentRuntime/generatedFiles.mts');
    const [first, second, undone] = stored('u10', 'documents/1_deck.pptx', 'documents/2_deck.pptx', 'documents/3_offer.docx');
    const files = [];
    const sent = [];
    const send = (event, data) => sent.push({ event, data });
    recordGeneratedFile(files, { name: 'deck.pptx', source: 'create_presentation', url: proxy(first) }, send, 'u10');
    recordGeneratedFile(files, { name: 'deck.pptx', source: 'create_presentation', url: proxy(second) }, send, 'u10');
    // undo_file_change: the card of the version before takes the place of the version this turn made.
    recordGeneratedFile(files, { name: 'offer.docx', source: 'office_edit', url: proxy(undone) }, send, 'u10');
    recordGeneratedFile(files, { name: 'offer.docx', source: 'undo_file_change', url: proxy(first), drops: proxy(undone) }, send, 'u10');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const rows = (await pg.query(`SELECT storage_key, next_attempt_at > NOW() + interval '23 hours' AS later FROM storage_object_deletions ORDER BY storage_key`)).rows;
    assert.deepStrictEqual(rows, [{ storage_key: first, later: true }, { storage_key: undone, later: true }]);
    // Not due yet: nothing is touched.
    await runSweep();
    assert.deepStrictEqual(calls, []);
    // Due: the card the stored answer kept (the version before, `first`) stays; the one taken back goes.
    await directConversation('dc-undo', 'u10');
    await convMessages.appendMessages('dc-undo', 'direct', [{ role: 'assistant', content: 'x', files: files.map((f) => ({ name: f.name, url: f.url })) }]);
    await pg.query('UPDATE storage_object_deletions SET next_attempt_at = NOW()');
    await runSweep();
    assert.deepStrictEqual([...objects].sort(), [first, second].sort());
    assert.deepStrictEqual(await queued(), []);
});

test('the files of the file panel go with the conversation: office_edit and restored versions, a delivered PDF, a built file and extracted pictures; a version another conversation shows stays', async () => {
    const { versionCard } = require('../../core/documents/officeFileVersions.mts');
    const [upload, edited, restored, pdf, built, picture] = stored('u11',
        'uploads/upload_1_offer.docx', 'documents/1_a_offer.docx', 'documents/2_b_offer.docx', 'documents/s0_offer.pdf', 'documents/3_c_budget.xlsx', 'images/0a1b--logo.png');
    const card = (key, version, name = 'offer.docx', format = 'docx') => versionCard({ name, version, derivedFrom: { name, version: version - 1 }, key, url: proxy(key), format, bytes: Buffer.from('PK') });
    await directConversation('dc-panel', 'u11');
    await directConversation('dc-other', 'u11');
    await convMessages.replaceMessages('dc-panel', 'direct', [
        { role: 'user', content: 'change it', attachments: [{ name: 'offer.docx', url: proxy(upload), storageKey: upload }] },
        { role: 'assistant', content: 'changed', files: [card(edited, 2)] },
        // "Restore this version" (usecases/files/restoreFileVersion.mts): a row of its own with the copy's card.
        { role: 'assistant', content: 'Version 1 of "offer.docx" was restored as version 3.', files: [card(restored, 3)], fileRestore: { name: 'offer.docx', from: 1, version: 3 } },
        { role: 'assistant', content: 'pdf', files: [{ kind: 'pdf', name: 'offer.pdf', url: proxy(pdf), source: 'document_download', officeOf: { name: 'offer.pdf', version: 1, storageKey: pdf, format: 'pdf' } }] },
        { role: 'assistant', content: 'built', files: [{ kind: 'spreadsheet', name: 'budget.xlsx', url: proxy(built), source: 'create_spreadsheet', officeOf: { name: 'budget.xlsx', version: 1, storageKey: built, format: 'xlsx' } }] },
    ]);
    // extract_file_images keeps pictures as assets of the conversation (stores/imageAssets.mts), named by ref only.
    await imageAssets.imageAssetStore().register({ userId: 'u11', conversationId: 'dc-panel', origin: 'extracted', storageKey: picture, mimeType: 'image/png' });
    // Another conversation of the same person shows the edited version.
    await convMessages.appendMessages('dc-other', 'direct', [{ role: 'assistant', content: 'here', files: [{ name: 'offer.docx', url: proxy(edited), source: 'show_file' }] }]);

    await deleteDirectConversation('dc-panel', 'u11');
    assert.deepStrictEqual(calls, []);
    await runSweep();
    assert.deepStrictEqual([...objects], [edited], 'only the version the other conversation shows is left');
});
