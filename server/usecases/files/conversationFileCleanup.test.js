'use strict';

/**
 * Deleting a conversation removes the previews of its files and leaves the files themselves to the conversation file
 * sweep (stores/agent/conversationFiles.mts): no object is deleted here, so the two never delete the same key.
 * Nothing goes when the conversation is not the caller's.
 *
 * Run: cd server && node --test usecases/files/conversationFileCleanup.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deleteConversationWithFiles, fileHashesOf } = require('./conversationFileCleanup.mts');
const { memoryStorage } = require('../../testUtils/libraryFile.testkit');

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const messages = [
    { id: 'm1', role: 'user', attachments: [{ name: 'Offer.docx', storageKey: 'users/ann/uploads/up_offer.docx', packageHash: H1 }] },
    { id: 'm2', role: 'assistant', files: [
        { source: 'office_edit', officeOf: { name: 'Offer.docx', version: 2, storageKey: 'users/ann/documents/1_aa_Offer.docx', packageHash: H2 } },
        { source: 'library_file', officeOf: { name: 'Plan.docx', version: 3, storageKey: 'users/ann/library/d1/v3-0d6c1f3e-4b7a-4a51-9f0e-2c1d3e4f5a6b.docx' } },
    ] },
];
const OBJECTS = ['users/ann/uploads/up_offer.docx', 'users/ann/documents/1_aa_Offer.docx', `users/ann/previews/${H1}-lo1.pdf`,
    `users/ann/previews/${H2}-lo1.pdf`, `users/ann/previews/${H3}-lo1.pdf`, 'users/ann/library/d1/v3-0d6c1f3e-4b7a-4a51-9f0e-2c1d3e4f5a6b.docx'];

function harness(owner = 'ann') {
    const storage = memoryStorage();
    storage.listDated = async (prefix) => [...storage.objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, lastModified: new Date() }));
    for (const key of OBJECTS) storage.objects.set(key, Buffer.from('x'));
    const deps = {
        readMessages: async (id, userId) => (userId === owner ? messages : null),
        deleteConversation: async (id, userId) => userId === owner,
        storage, log: { info() {}, warn() {} },
    };
    return { storage, deps };
}

test('the previews of the conversation\'s files go; every file object is left to the sweep', async () => {
    const h = harness();
    assert.equal(await deleteConversationWithFiles({ conversationId: 'c1', userId: 'ann' }, h.deps), true);
    assert.deepEqual([...h.storage.objects.keys()].sort(), OBJECTS.filter((k) => !k.includes(H1) && !k.includes(H2)).sort());
});

test('a conversation that is not the caller\'s removes nothing', async () => {
    const h = harness('ann');
    assert.equal(await deleteConversationWithFiles({ conversationId: 'c1', userId: 'eve' }, h.deps), false);
    assert.equal(h.storage.objects.size, OBJECTS.length);
});

test('the hashes of cards and kept uploads are named', () => {
    assert.deepEqual(fileHashesOf(messages).sort(), [H1, H2]);
});
