'use strict';

/**
 * Deleting a conversation removes the file versions the chat stored and the previews of its files; it leaves the
 * person's other files, a library file the chat worked on, and everything when the conversation is not theirs.
 *
 * Run: cd server && node --test usecases/files/conversationFileCleanup.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deleteConversationWithFiles, chatObjectsOf } = require('./conversationFileCleanup.mts');
const { memoryStorage } = require('../../testUtils/libraryFile.testkit');

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const messages = [
    { id: 'm1', role: 'user', attachments: [{ name: 'Offer.docx', storageKey: 'users/ann/uploads/up_offer.docx', packageHash: H1 }] },
    { id: 'm2', role: 'assistant', files: [
        { source: 'office_edit', officeOf: { name: 'Offer.docx', version: 2, storageKey: 'users/ann/documents/1_aa_Offer.docx', packageHash: H2 } },
        { source: 'library_file', officeOf: { name: 'Plan.docx', version: 3, storageKey: 'users/ann/library/d1/v3-0d6c1f3e-4b7a-4a51-9f0e-2c1d3e4f5a6b.docx' } },
        { source: 'office_edit', officeOf: { name: 'X.docx', version: 2, storageKey: 'users/eve/documents/1_bb_X.docx' } },
    ] },
];

function harness(owner = 'ann') {
    const storage = memoryStorage();
    storage.listDated = async (prefix) => [...storage.objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, lastModified: new Date() }));
    for (const key of ['users/ann/uploads/up_offer.docx', 'users/ann/documents/1_aa_Offer.docx', 'users/ann/documents/9_zz_Other.docx',
        `users/ann/previews/${H1}-lo1.pdf`, `users/ann/previews/${H2}-lo1.pdf`, `users/ann/previews/${H3}-lo1.pdf`, 'users/ann/library/d1/v3-0d6c1f3e-4b7a-4a51-9f0e-2c1d3e4f5a6b.docx']) {
        storage.objects.set(key, Buffer.from('x'));
    }
    const deleted = [];
    const deps = {
        readMessages: async (id, userId) => (userId === owner ? messages : null),
        deleteConversation: async (id, userId) => { if (userId !== owner) return false; deleted.push(id); return true; },
        storage, log: { info() {}, warn() {} },
    };
    return { storage, deleted, deps };
}

test('the chat\'s own versions and every file\'s previews go; uploads, other files and library files stay', async () => {
    const h = harness();
    assert.equal(await deleteConversationWithFiles({ conversationId: 'c1', userId: 'ann' }, h.deps), true);
    const left = [...h.storage.objects.keys()].sort();
    assert.deepEqual(left, [
        'users/ann/documents/9_zz_Other.docx',
        'users/ann/library/d1/v3-0d6c1f3e-4b7a-4a51-9f0e-2c1d3e4f5a6b.docx',
        `users/ann/previews/${H3}-lo1.pdf`,
        'users/ann/uploads/up_offer.docx',
    ].sort(), 'uploads are left to the upload cleanup; a library file is the library\'s');
});

test('a conversation that is not the caller\'s removes nothing', async () => {
    const h = harness('ann');
    assert.equal(await deleteConversationWithFiles({ conversationId: 'c1', userId: 'eve' }, h.deps), false);
    assert.equal(h.storage.objects.size, 7);
});

test('only own version keys and real hashes are named', () => {
    const { versionKeys, hashes } = chatObjectsOf(messages, 'ann');
    assert.deepEqual(versionKeys, ['users/ann/documents/1_aa_Offer.docx']);
    assert.deepEqual(hashes.sort(), [H1, H2]);
});
