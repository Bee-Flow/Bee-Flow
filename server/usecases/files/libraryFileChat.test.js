'use strict';

/**
 * Saving a chat's file to Documents (libraryFileChat.mts saveChatFileToLibrary) when the same file is saved twice at
 * once: the store refuses the second row by its origin key, and that save answers with the file the first one made.
 * The routes and the store themselves: routes/studioDocuments/libraryFiles.test.js.
 *
 * Run: cd server && node --test usecases/files/libraryFileChat.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { saveChatFileToLibrary } = require('./libraryFileChat.mts');

const KEY = 'users/ann/uploads/upload_1_offer.docx';
const BYTES = Buffer.from('PK offer');

function deps(found) {
    const added = [];
    return {
        added,
        readMessages: async () => [{ id: 'm1', role: 'user', attachments: [{ name: 'Offer.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', storageKey: KEY, format: 'docx' }] }],
        appendRow: async () => undefined,
        files: {
            findByOrigin: async () => found.shift() ?? null,
            addFile: async () => { throw Object.assign(new Error('This file is already in Documents.'), { status: 409, errorClass: 'already_in_documents' }); },
            getFile: async (id) => ({ document: { id, name: 'Offer.docx' }, versions: [{ version: 1, by: 'upload', conversationId: 'c1', chatVersion: 1, storageKey: 'k', url: 'u', format: 'docx', size: 8 }], canEdit: true }),
            addVersion: async (...args) => { added.push(args); return { status: 'written' }; },
        },
        createConversation: async () => 'x',
        conversationTitle: async () => null,
        mayAddToProject: async () => true,
        storage: { isAvailable: () => true, streamFile: async () => ({ stream: Readable.from([BYTES]), contentLength: BYTES.length }) },
        limits: { maxFileBytes: 0, maxVersions: 20 },
    };
}

test('a save that lost the race to the same save answers with the file the other one made', async () => {
    const d = deps([null, 'doc-1']);
    const saved = await saveChatFileToLibrary({ conversationId: 'c1', name: 'Offer.docx', userId: 'ann' }, d);
    assert.deepEqual([saved.document.id, saved.alreadyInDocuments], ['doc-1', true]);
    assert.equal(d.added.length, 0, 'nothing newer in the chat, so no version is added');
});

test('a refusal that is not the race is the caller\'s answer', async () => {
    const d = deps([null, null]);
    await assert.rejects(saveChatFileToLibrary({ conversationId: 'c1', name: 'Offer.docx', userId: 'ann' }, d), (e) => e.errorClass === 'already_in_documents');
});

/** "Ask Bee" on a library file: the row the model reads back on every later turn of that chat. */
async function askedRow(view) {
    const rows = [];
    const { askAboutLibraryFile } = require('./libraryFileChat.mts');
    await askAboutLibraryFile({ documentId: view.document.id, userId: 'ann' }, {
        ...deps([]),
        files: { ...deps([]).files, getFile: async () => view, keepBlank: async () => undefined },
        readMessages: async () => [],
        appendRow: async (_id, _user, row) => { rows.push(row); },
    });
    return rows[0];
}

test('the row about a library file names no place in English: the model copied "in Documents" into a Dutch answer', async () => {
    const version = (by) => ({ version: 1, by, storageKey: 'k', url: 'u', format: 'docx', size: 8 });
    const views = [
        { document: { id: 'd1', name: 'Brief' }, versions: [version('upload')], canEdit: true },
        { document: { id: 'd2', name: 'Brief' }, versions: [version('upload')], canEdit: false },
        { document: { id: 'd3', name: 'Naamloos document' }, versions: [version('blank')], canEdit: true },
    ];
    for (const view of views) {
        const row = await askedRow(view);
        assert.match(row.content, /"Brief\.docx"|"Naamloos document\.docx"/, 'the row still names the file');
        assert.doesNotMatch(row.content, /Documents/, row.content);
    }
});

test('Edit in Documents on a deck the chat built before cards named their version: the deck is found and kept, not "file not found"', async () => {
    const d = deps([null]);
    const made = [];
    d.readMessages = async () => [{ id: 'm1', role: 'assistant', files: [{ kind: 'presentation', name: 'Kwartaal.pptx', url: '/api/storage/file/users/ann/documents/1764_Kwartaal.pptx' }] }];
    d.files.addFile = async (input) => { made.push(input); return { id: 'doc-9', name: input.title }; };
    const saved = await saveChatFileToLibrary({ conversationId: 'c1', name: 'Kwartaal.pptx', userId: 'ann' }, d);
    assert.deepEqual([saved.document.id, saved.alreadyInDocuments], ['doc-9', false]);
    assert.equal(made[0].versions.length, 1);
});

test('Edit on a chat\'s copy of a Documents file opens that Documents file instead of refusing it as "already in Documents"', async () => {
    const libKey = 'users/ben/library/doc-lib/v1-0b6f4a9e-2a4c-4c39-9a51-0d8c1f7e2b11.docx';
    const copyKey = 'users/ann/documents/9_ab_brief.docx';
    const card = (key, version) => ({ name: 'Brief.docx', source: 'office_edit', officeOf: { name: 'Brief.docx', version, storageKey: key, format: 'docx', ...(version > 1 ? { derivedFrom: { name: 'Brief.docx', version: version - 1 } } : {}) } });
    const d = deps([]);
    d.readMessages = async () => [{ id: 'm1', role: 'assistant', files: [card(libKey, 1)] }, { id: 'm2', role: 'assistant', files: [card(copyKey, 2)] }];
    const asked = [];
    d.files.getFile = async (id, userId) => { asked.push([id, userId]); return id === 'doc-lib' ? { document: { id, name: 'Brief.docx' }, versions: [], canEdit: false } : null; };
    d.files.addFile = async () => { throw new Error('no second file'); };
    const saved = await saveChatFileToLibrary({ conversationId: 'c1', name: 'Brief.docx', userId: 'ann' }, d);
    assert.deepEqual([saved.document.id, saved.alreadyInDocuments], ['doc-lib', true]);
    assert.deepEqual(asked, [['doc-lib', 'ann']], 'read as the reader, whose access decides');
    assert.equal(d.added.length, 0, 'no version is added to it');
});

test('a chat\'s copy of a Documents file the reader can no longer open is still refused', async () => {
    const libKey = 'users/ben/library/doc-gone/v1-0b6f4a9e-2a4c-4c39-9a51-0d8c1f7e2b11.docx';
    const d = deps([]);
    d.readMessages = async () => [{ id: 'm1', role: 'assistant', files: [{ name: 'Brief.docx', source: 'office_edit', officeOf: { name: 'Brief.docx', version: 1, storageKey: libKey, format: 'docx' } }] }];
    d.files.getFile = async () => null;
    await assert.rejects(saveChatFileToLibrary({ conversationId: 'c1', name: 'Brief.docx', userId: 'ann' }, d), (e) => e.status === 409 && e.code === 'already_in_documents');
});
