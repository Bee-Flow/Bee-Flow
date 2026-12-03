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
