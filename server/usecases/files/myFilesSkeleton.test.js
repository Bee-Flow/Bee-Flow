/**
 * usecases/files/myFilesSkeleton.mts: a stored chat message reduced to its file fields, from an allow-list.
 * Text, extracted text, inline data, selections and tool output never pass; a storage key or a stored-file
 * address passes only under the asking person's own users/<id>/ prefix.
 *
 * Run: cd server && node --test usecases/files/myFilesSkeleton.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fileSkeletonOf, ownStorageUrl } = require('./myFilesSkeleton.mts');

const ME = 'ann';
const url = (key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`;

test('a user message keeps the name, type and own key of each attachment and nothing else', () => {
    const out = fileSkeletonOf({
        id: 'm1', role: 'user', content: 'the text I typed', timestamp: '2026-12-01T10:00:00.000Z',
        selection: { text: 'selected words' },
        attachments: [
            { name: 'Quote.docx', type: 'application/docx', storageKey: 'users/ann/uploads/q.docx', url: url('users/ann/uploads/q.docx'), extractedText: 'extracted body', content: 'data:application/docx;base64,QUJD', read: { state: 'ok' } },
            { name: 'theirs.pdf', type: 'application/pdf', storageKey: 'users/bob/x.pdf', url: url('users/bob/x.pdf') },
        ],
    }, ME);
    assert.deepEqual(out, {
        role: 'user', timestamp: '2026-12-01T10:00:00.000Z',
        attachments: [
            { name: 'Quote.docx', type: 'application/docx', url: url('users/ann/uploads/q.docx'), storageKey: 'users/ann/uploads/q.docx' },
            { name: 'theirs.pdf', type: 'application/pdf' },
        ],
    });
});

test('an answer keeps its version cards, own pictures and restore, and drops show-file cards and inline data', () => {
    const out = fileSkeletonOf({
        role: 'assistant', content: 'here it is', timestamp: 1764583200000, toolCalls: [{ name: 'office_edit', output: 'tool output' }],
        files: [
            { name: 'Quote v2.docx', kind: 'document', url: url('users/ann/v/2.docx'), source: 'office_edit', documentId: 'doc-1', builtVersion: 'fp1', webUrl: 'https://elsewhere.example/x',
                officeOf: { name: 'Quote v2.docx', version: 2, storageKey: 'users/ann/v/2.docx', line: 'Quote.docx', changed: ['s1'], derivedFrom: { name: 'Quote.docx', version: 1 } } },
            { source: 'show_file', name: 'Quote.docx', officeOf: { name: 'Quote.docx', version: 1 } },
            { name: 'Stolen.docx', url: url('users/bob/s.docx'), officeOf: { name: 'Stolen.docx', version: 1, storageKey: 'users/bob/s.docx' } },
            { url: url('users/ann/nameless.docx') },
        ],
        images: [
            { url: url('users/ann/img/a.png'), filename: 'a.png', mimeType: 'image/png', data: 'QUJD' },
            { url: url('users/bob/img/b.png'), filename: 'b.png' },
            { data: 'QUJD', mimeType: 'image/png' },
        ],
        fileRestore: { name: 'Quote.docx', from: 1, version: 3, extra: 'x' },
    }, ME);
    assert.deepEqual(out, {
        role: 'assistant', timestamp: 1764583200000,
        files: [
            { name: 'Quote v2.docx', kind: 'document', url: url('users/ann/v/2.docx'), documentId: 'doc-1', builtVersion: 'fp1', source: 'office_edit',
                officeOf: { name: 'Quote v2.docx', version: 2, storageKey: 'users/ann/v/2.docx', line: 'Quote.docx', derivedFrom: { name: 'Quote.docx', version: 1 } } },
            { name: 'Stolen.docx', officeOf: { name: 'Stolen.docx', version: 1 } },
        ],
        images: [{ url: url('users/ann/img/a.png'), filename: 'a.png', mimeType: 'image/png' }],
        fileRestore: { from: 1, version: 3 },
    });
});

test('a message without any file, or of another role, is no skeleton', () => {
    assert.equal(fileSkeletonOf({ role: 'assistant', content: 'just words' }, ME), null);
    assert.equal(fileSkeletonOf({ role: 'user', content: 'x', attachments: [{ type: 'text/plain' }] }, ME), null);
    assert.equal(fileSkeletonOf({ role: 'tool', attachments: [{ name: 'a.pdf' }] }, ME), null);
    assert.equal(fileSkeletonOf(null, ME), null);
});

test('a stored-file address counts as own only under the person\'s prefix, without traversal', () => {
    assert.equal(ownStorageUrl(url('users/ann/a.pdf'), ME), true);
    assert.equal(ownStorageUrl(`${url('users/ann/a.pdf')}?v=2`, ME), true);
    assert.equal(ownStorageUrl(url('users/annabel/a.pdf'), ME), false);
    assert.equal(ownStorageUrl('/api/storage/file/users/ann/../bob/a.pdf', ME), false);
    assert.equal(ownStorageUrl('https://example.test/api/storage/file/users/ann/a.pdf', ME), false);
    assert.equal(ownStorageUrl('data:image/png;base64,QUJD', ME), false);
    assert.equal(ownStorageUrl(url('users/ann/a.pdf'), ''), false);
});

test('a card of a Documents file keeps the document it is a version of, so the overview folds it under that file', () => {
    const out = fileSkeletonOf({
        role: 'assistant',
        files: [{ name: 'Memo.docx', url: '/api/studio-documents/doc-9/file/download?version=3', source: 'office_edit', documentId: 'doc-9',
            officeOf: { name: 'Memo.docx', version: 3, storageKey: 'users/bob/library/doc-9/v3-x.docx', library: { documentId: 'doc-9', other: 'x' } } }],
    }, ME);
    assert.deepEqual(out.files[0].officeOf, { name: 'Memo.docx', version: 3, library: { documentId: 'doc-9' } }, 'another person\'s key stays out; the document id comes along');
});
