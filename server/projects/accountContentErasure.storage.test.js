/**
 * projects/accountContentErasure.js eraseStoragePrefix: an erased account leaves nothing in
 * object storage. A person's objects sit under two prefixes: `users/<id>/` (chat attachments,
 * images, recordings, page files) and `studio-apps/<id>/` (the per-app SQLite file, which a
 * server on Postgres keeps as a backup after it moved the app, attachments, dataset files).
 * Local-disk mode (no RUSTFS_* in the environment), on a temp root.
 *
 * Run: cd server && node --test projects/accountContentErasure.storage.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-erasure-storage-'));
process.env.STORAGE_LOCAL_ROOT = root;
delete process.env.RUSTFS_ENDPOINT;
delete process.env.RUSTFS_ACCESS_KEY;
delete process.env.RUSTFS_SECRET_KEY;

const storageStore = require('../stores/storageStore');
const { eraseStoragePrefix } = require('./accountContentErasure');

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** @param {...string} segments */
const exists = (...segments) => fs.existsSync(path.join(root, ...segments));

test('both prefixes of the person go, and nobody else\'s objects do', async () => {
    assert.equal(await storageStore.init(), true);
    const put = (/** @type {string} */ key) => storageStore.uploadFile(key, Buffer.from('x'), 'application/octet-stream');
    await put('users/u1/images/a.png');
    await put(storageStore.buildStudioAppKey('u1', 'app-moved'));
    await put(storageStore.buildStudioAppAttachmentKey('u1', 'app-moved', 'abc123'));
    await put(storageStore.buildStudioAppKey('u1', 'app-two'));
    await put(storageStore.buildStudioAppKey('u10', 'app-of-someone-else'));
    await put('users/u10/images/b.png');

    assert.equal(await eraseStoragePrefix('u1'), 4, 'the count names every object removed');

    assert.equal(exists('users', 'u1'), false);
    assert.equal(exists('studio-apps', 'u1'), false, 'the kept SQLite files and the attachments of the person\'s apps are gone');
    assert.equal(exists('studio-apps', 'u10', 'app-of-someone-else', 'data.db'), true, 'a prefix is a directory, not a string match');
    assert.equal(exists('users', 'u10', 'images', 'b.png'), true);
    assert.equal(await eraseStoragePrefix('u1'), 0, 'idempotent');
});
