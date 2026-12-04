'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { libraryFileKey, parseLibraryFileKey, isLibraryFileKey, inLibraryPrefix, libraryFilePrefix, keyExtension, libraryFileUrl } = require('./libraryFileKeys.mts');
const { encryptBytes, decryptBytes, contentKeyOf, newFileKey, isEncrypted } = require('./libraryFileCrypto.mts');
const { libraryFormatOf, familyOfFormat, fileTitle } = require('./libraryFileFormats.mts');

test('a key names the owner, the document and the version, never the file', () => {
    const key = libraryFileKey('ann', 'doc-1', 3, 'DOCX');
    assert.match(key, /^users\/ann\/library\/doc-1\/v3-[0-9a-f-]{36}\.docx$/);
    assert.deepEqual(parseLibraryFileKey(key), { ownerId: 'ann', documentId: 'doc-1', version: 3, extension: 'docx' });
    assert.equal(isLibraryFileKey(key), true);
    assert.ok(key.startsWith(libraryFilePrefix('ann', 'doc-1')));
    assert.equal(keyExtension('../x'), 'bin');
    assert.equal(libraryFileUrl('doc-1', 3), '/api/studio-documents/doc-1/file/download?version=3');
});

test('anything else is not a library key: another prefix, a path trick, a missing version', () => {
    for (const key of ['users/ann/documents/1_x.docx', 'users/ann/library/../v1-a.docx', 'users/ann/library/d/x.docx', 'users/ann/library/d/v0-a.docx',
        'users/ann/library/d/v1-a.b.docx', 'shared/library/d/v1-a.docx', 'users/ann/library/d/e/v1-a.docx', 42, null]) {
        assert.equal(parseLibraryFileKey(key), null, String(key));
    }
    assert.equal(inLibraryPrefix('users/ann/library/whatever'), true, 'the proxy refuses the whole part');
    assert.equal(inLibraryPrefix('users/ann/uploads/x'), false);
    assert.throws(() => libraryFileKey('a/b', 'd', 1, 'docx'));
});

test('bytes are bound to their version and their file key; the duplicate key is keyed per file', () => {
    const fileKey = newFileKey();
    const bytes = Buffer.from('the file');
    const stored = encryptBytes(bytes, fileKey, 'v-1');
    assert.equal(isEncrypted(stored), true);
    assert.deepEqual(decryptBytes(stored, fileKey, 'v-1'), bytes);
    assert.throws(() => decryptBytes(stored, fileKey, 'v-2'), 'another version id does not open');
    assert.throws(() => decryptBytes(stored, newFileKey(), 'v-1'), 'another key does not open');
    assert.notEqual(contentKeyOf(bytes, fileKey), contentKeyOf(bytes, newFileKey()));
    assert.equal(contentKeyOf(bytes, null).length, 64);
});

test('the formats the library keeps, their families, and a safe title', () => {
    assert.equal(libraryFormatOf('Scan.JPG'), 'jpeg');
    assert.equal(libraryFormatOf('x', 'application/pdf'), 'pdf');
    assert.equal(libraryFormatOf('notes.txt', 'text/plain'), null);
    assert.equal(familyOfFormat('pptm'), 'powerpoint');
    assert.equal(fileTitle('  a\u0000b.docx ', 'File'), 'a b.docx');
    assert.equal(fileTitle('', 'File'), 'File');
});

test('the conversation file sweep never queues a library key, and keeps any key a library version names', () => {
    const { chatFileKey } = require('../agent/conversationFiles.mts');
    const { REFERENCE_COLUMNS } = require('../storage/deletionQueue.mts');
    assert.equal(chatFileKey(libraryFileKey('ann', 'doc-1', 1, 'docx')), null, 'no conversation records it');
    assert.ok(REFERENCE_COLUMNS.some(([table, column]) => table === 'studio_document_file_versions' && column === 'storage_key'));
});
