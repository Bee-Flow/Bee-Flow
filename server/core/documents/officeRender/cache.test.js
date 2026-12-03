'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { createPreviewCache, isOwnerPrefix, previewKey, sweepExpiredPreviews } = require('./cache.mts');

const SHA = 'ab'.repeat(32);
const DAY = 24 * 60 * 60 * 1000;

/** An in-memory object store with the calls the preview cache makes. */
function memoryStorage(objects = new Map()) {
    const deleted = [];
    return {
        objects, deleted,
        isAvailable: () => true,
        streamFile: async (key) => {
            if (!objects.has(key)) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
            return { stream: Readable.from([objects.get(key).body]) };
        },
        uploadFile: async (key, body, contentType) => { objects.set(key, { body, contentType, at: new Date(0) }); },
        deleteFile: async (key) => { deleted.push(key); objects.delete(key); },
        listChildPrefixes: async (prefix) => [...new Set([...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `${prefix}${k.slice(prefix.length).split('/')[0]}/`))],
        listDated: async (prefix) => [...objects.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, lastModified: o.at })),
    };
}

test('the key lives under the owner prefix, by file hash and converter version', () => {
    assert.equal(previewKey('users/u1/', SHA, '1.1-lo-abc'), `users/u1/previews/${SHA}-1.1-lo-abc.pdf`);
    for (const bad of ['users/', 'users/../', 'users/a/b/', 'shared/a/', 'users/a', '/users/a/', 'users/a b/', 7]) {
        assert.equal(isOwnerPrefix(bad), false, String(bad));
    }
    assert.throws(() => previewKey('users/../', SHA, 'v'));
    assert.throws(() => previewKey('users/u1/', 'xyz', 'v'));
    assert.throws(() => previewKey('users/u1/', SHA, 'a/b'));
});

test('read gives the stored PDF, or null when there is none', async () => {
    const storage = memoryStorage();
    const cache = createPreviewCache(storage);
    const key = previewKey('users/u1/', SHA, 'v1');
    assert.equal(await cache.read(key), null);
    await cache.write(key, Buffer.from('%PDF-1.7'));
    assert.equal(storage.objects.get(key).contentType, 'application/pdf');
    assert.equal((await cache.read(key)).toString(), '%PDF-1.7');
});

test('the sweep removes previews past their days, and nothing else', async () => {
    const at = (days) => new Date(100 * DAY - days * DAY);
    const objects = new Map([
        [`users/a/previews/${SHA}-v1.pdf`, { body: 'x', at: at(31) }],
        [`users/a/previews/${'cd'.repeat(32)}-v1.pdf`, { body: 'x', at: at(2) }],
        [`users/b/previews/${SHA}-v1.pdf`, { body: 'x', at: at(45) }],
        ['users/b/uploads/old.docx', { body: 'x', at: at(400) }],
    ]);
    const storage = memoryStorage(objects);
    assert.equal(await sweepExpiredPreviews(storage, 30, 100 * DAY), 2);
    assert.deepEqual(storage.deleted.sort(), [`users/a/previews/${SHA}-v1.pdf`, `users/b/previews/${SHA}-v1.pdf`]);
    assert.ok(objects.has('users/b/uploads/old.docx'), 'a file that is not a preview stays');
    assert.equal(await sweepExpiredPreviews(storage, 0, 100 * DAY), 0, '0 days keeps everything');
});
