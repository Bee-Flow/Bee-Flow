/**
 * "Restore this version" (usecases/files/restoreFileVersion.mts) on a file line: restoring the person's
 * upload after the AI saved its result under another name makes a new latest version of the renamed
 * file (the line goes on under the name it has now), with the upload's bytes. A file with one name
 * keeps its own name and numbering. Stores and storage injected.
 *
 * Run: cd server && node --test usecases/files/restoreFileVersion.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { restoreFileVersion } = require('./restoreFileVersion.mts');

const UPLOAD = 'users/ann/uploads/1_Letter.docx';

function depsFor(messages) {
    const files = new Map([[UPLOAD, Buffer.from('PK original')], ['users/ann/documents/2_Letter-neat.docx', Buffer.from('PK neat')]]);
    const appended = [];
    let n = 10;
    return {
        files,
        appended,
        deps: {
            readMessages: async (id, userId) => (id === 'c1' && userId === 'ann' ? messages : null),
            appendRow: async (_id, _userId, row) => { appended.push(row); },
            storage: {
                isAvailable: () => true,
                streamFile: async (key) => ({ stream: Readable.from([files.get(key)]), contentLength: files.get(key).length }),
                uploadFile: async (key, buffer) => { files.set(key, buffer); },
                buildKey: (userId, category, name) => `users/${userId}/${category}/${++n}_${name}`,
                buildProxyUrl: (key) => `/api/storage/file/${key}`,
            },
            limits: { maxFileBytes: 0, maxVersions: 20 },
        },
    };
}

const upload = { id: 'm1', role: 'user', content: 'tidy this', attachments: [{ name: 'Letter.docx', storageKey: UPLOAD, format: 'docx', extractedText: 'x' }] };
const card = (name, version, key, extra = {}) => ({ officeOf: { name, version, storageKey: key, format: 'docx', ...extra } });

test('restoring the upload of a renamed file makes the next version of the renamed file', async () => {
    const messages = [upload, { id: 'm2', role: 'assistant', content: 'done', files: [card('Letter-neat.docx', 3, 'users/ann/documents/2_Letter-neat.docx', { line: 'Letter.docx', derivedFrom: { name: 'Letter-neat.docx', version: 2 } })] }];
    const { deps, files, appended } = depsFor(messages);
    const { card: made, row } = await restoreFileVersion({ key: UPLOAD, conversationId: 'c1', userId: 'ann' }, deps);
    assert.equal(made.name, 'Letter-neat.docx');
    assert.equal(made.officeOf.version, 4);
    assert.equal(made.officeOf.line, 'Letter.docx');
    assert.deepEqual(made.officeOf.derivedFrom, { name: 'Letter.docx', version: 1 });
    assert.deepEqual(files.get(made.officeOf.storageKey), Buffer.from('PK original'));
    assert.deepEqual(row.fileRestore, { name: 'Letter-neat.docx', from: 1, version: 4 });
    assert.equal(row.content, 'Version 1 of "Letter.docx" was restored as version 4 of "Letter-neat.docx".');
    assert.deepEqual(appended, [row]);
});

test('a file with one name is restored under that name, as before', async () => {
    const messages = [upload, { id: 'm2', role: 'assistant', content: 'done', files: [card('Letter.docx', 2, 'users/ann/documents/2_Letter-neat.docx')] }];
    const { deps } = depsFor(messages);
    const { card: made, row } = await restoreFileVersion({ key: UPLOAD, conversationId: 'c1', userId: 'ann' }, deps);
    assert.equal(made.name, 'Letter.docx');
    assert.equal(made.officeOf.version, 3);
    assert.equal(made.officeOf.line, undefined);
    assert.equal(row.content, 'Version 1 of "Letter.docx" was restored as version 3.');
});
