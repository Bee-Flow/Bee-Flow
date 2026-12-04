'use strict';

/**
 * A file attached in a chat whose bytes are those of a file the person already keeps in Documents names that file
 * (attachmentLibraryTwin.mts), so the overview folds the chat's copy under it instead of counting another copy.
 *
 * Run: cd server && node --test usecases/files/attachmentLibraryTwin.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { markLibraryTwins } = require('./attachmentLibraryTwin.mts');

const LOGO = Buffer.from('PNG the logo');
const dataUrl = (bytes, type) => `data:${type};base64,${bytes.toString('base64')}`;

test('an upload with the bytes of a library file of the person names that file; others stay as they are', async () => {
    const asked = [];
    const sameFileOf = async (userId, bytes, format) => { asked.push([userId, format]); return bytes.equals(LOGO) ? 'doc-logo' : null; };
    const incoming = [
        { name: 'logo.png', type: 'image/png', content: dataUrl(LOGO, 'image/png') },
        { name: 'other.png', type: 'image/png', content: dataUrl(Buffer.from('PNG another'), 'image/png') },
        { name: 'notes.txt', type: 'text/plain', content: 'plain text' },
    ];
    const persisted = [
        { name: 'logo.png', type: 'image/png', storageKey: 'users/ann/uploads/upload_1.png' },
        { name: 'other.png', type: 'image/png', storageKey: 'users/ann/uploads/upload_2.png' },
        { name: 'notes.txt', type: 'text/plain' },
    ];
    await markLibraryTwins({ userId: 'ann', incoming, persisted }, { sameFileOf });
    assert.deepEqual(persisted.map((p) => p.library ?? null), [{ documentId: 'doc-logo' }, null, null]);
    assert.deepEqual(asked, [['ann', 'png'], ['ann', 'png']], 'only a kept original of a kind Documents keeps is looked up');
});

test('a lookup that fails leaves the attachment as it is: the turn goes on', async () => {
    const persisted = [{ name: 'logo.png', type: 'image/png', storageKey: 'users/ann/uploads/upload_1.png' }];
    await markLibraryTwins({ userId: 'ann', incoming: [{ name: 'logo.png', type: 'image/png', content: dataUrl(LOGO, 'image/png') }], persisted }, { sameFileOf: async () => { throw new Error('sealed'); } });
    assert.equal(persisted[0].library, undefined);
});

test('the overview\'s skeleton carries the library file an attachment is', () => {
    const { fileSkeletonOf } = require('./myFilesSkeleton.mts');
    const out = fileSkeletonOf({ role: 'user', attachments: [{ name: 'logo.png', type: 'image/png', storageKey: 'users/ann/uploads/u.png', library: { documentId: 'doc-logo' } }] }, 'ann');
    assert.deepEqual(out.attachments[0].library, { documentId: 'doc-logo' });
});
