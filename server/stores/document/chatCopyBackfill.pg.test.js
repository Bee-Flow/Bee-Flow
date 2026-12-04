'use strict';

/**
 * The copies chat builds left in Documents are linked to their conversation only where a stored card proves it: the
 * card names the copy and the tool, the copy is the conversation owner's and of that tool's kind. Sealed messages,
 * another owner's document, the wrong kind and a document no card names stay as they are; a second run links nothing.
 *
 * Run: cd server && node --test stores/document/chatCopyBackfill.pg.test.js
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');
const { backfillChatCopyLinks, copiesNamedIn } = require('./chatCopyBackfill.mts');

const kit = useLibraryFileKit();
before(async () => {
    await kit.pg.exec(`
        CREATE TABLE IF NOT EXISTS direct_conversations (id TEXT PRIMARY KEY, user_id TEXT);
        CREATE TABLE IF NOT EXISTS agent_conversations (id TEXT PRIMARY KEY, user_id TEXT);
        CREATE TABLE IF NOT EXISTS conversation_messages (id TEXT PRIMARY KEY, conversation_id TEXT, conversation_type TEXT, meta_json TEXT);
        INSERT INTO direct_conversations VALUES ('c1', 'ann'), ('c2', 'ann');
    `);
});

const card = (source, documentId) => ({ kind: 'word', name: 'x', source, documentId, url: '/x' });
const page = (userId = 'ann') => kit.store.createDocument({ userId, name: 'Offerte', docType: 'page', bodyHtml: '<p>x</p>' });

test('only a copy a stored card proves is linked, once', async () => {
    const proven = await page();
    const sheet = await kit.store.createDocument({ userId: 'ann', name: 'Cijfers', docType: 'page', bodyHtml: '<p>y</p>' });
    const sealed = await page();
    const others = await page('ben');
    const unnamed = await page();
    const msg = (id, conv, meta) => kit.pg.query('INSERT INTO conversation_messages VALUES ($1, $2, $3, $4)', [id, conv, 'direct', meta]);
    await msg('m1', 'c1', JSON.stringify({ files: [card('create_word_document', proven.id), card('create_spreadsheet', sheet.id), card('create_word_document', others.id)] }));
    await msg('m2', 'c2', JSON.stringify({ _bfenc: 1, ct: 'ab', files: [card('create_word_document', sealed.id)], documentId: 'x' }));
    await msg('m3', 'c2', JSON.stringify({ files: [{ source: 'office_edit', documentId: unnamed.id }] }));
    assert.equal(await backfillChatCopyLinks(), 1);
    const copyOf = async (id) => (await kit.pg.query('SELECT copy_of, hidden_from_list FROM studio_documents WHERE id = $1', [id])).rows[0];
    assert.deepEqual(await copyOf(proven.id), { copy_of: 'conversation:c1', hidden_from_list: false }, 'linked, still listed');
    for (const doc of [sheet, sealed, others, unnamed]) assert.equal((await copyOf(doc.id)).copy_of, null);
    assert.equal(await backfillChatCopyLinks(), 0, 'a second run links nothing');
});

test('an uploaded workbook names the sheet it was imported as: that sheet is linked too, and nothing else an upload names', () => {
    const upload = (name, documentId) => ({ name, type: 'x', storageKey: `users/ann/uploads/${name}`, documentId });
    assert.deepEqual(copiesNamedIn(JSON.stringify({ attachments: [upload('Uren.xlsx', 's1'), upload('Plan.docx', 'p1'), { name: 'Cijfers.csv' }] })), [['s1', 'spreadsheet']]);
});

test('the cards a message names: copying tools only, nothing from a sealed message', () => {
    assert.deepEqual(copiesNamedIn(JSON.stringify({ files: [card('create_presentation', 'd1'), card('show_file', 'd2')] })), [['d1', 'presentation']]);
    assert.deepEqual(copiesNamedIn('{"_bfenc":1,"ct":"00"}'), []);
    assert.deepEqual(copiesNamedIn('not json'), []);
});
