// @typecheck
/**
 * Files a person's tools produce (changed office copies, generated audio and video, extracted pictures) are sealed in
 * storage under the person's own key (stores/storage/ownerUpload.mts), on a real Postgres (PGlite) with the real scope
 * keys and local-disk storage; an upload without an owner is kept as it is. The readers get the bytes back.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/documents/ownerFiles.sealed.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'owner-files-seal-test-master-key-0123456789';
delete process.env.RUSTFS_ENDPOINT;
process.env.STORAGE_LOCAL_ROOT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'owner-files-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../boot/lateBoundPorts');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../../stores/userStore');
const storage = require('../../stores/storageStore');

const SECRET = 'salary-of-omar-4711';

/** @param {string} objectKey @param {boolean} raw */
const read = async (objectKey, raw) => {
    const parts = [];
    for await (const c of (await (raw ? storage.streamStoredFile(objectKey) : storage.streamFile(objectKey))).stream) parts.push(c);
    return Buffer.concat(parts);
};

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-o', name: 'org-o' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'omar', username: 'omar', email: 'omar@files.test', passwordHash: 'x', role: 'user', organizationId: 'org-o', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-o'`);
    await require('../../stores/scopeKeyStore.mts').initDB();
    await storage.init();
}, { timeout: 120_000 });
after(close);

test('a changed office copy is sealed on disk and downloads as it was', async () => {
    const { storeVersion } = require('./officeFileVersions.mts');
    const bytes = Buffer.from(`PK sheet ${SECRET}`);
    const { key: objectKey } = await storeVersion({ userId: 'omar', name: 'pay.xlsx', bytes, format: 'xlsx' }, storage);
    assert.ok(!(await read(objectKey, true)).includes(Buffer.from(SECRET)));
    assert.deepStrictEqual(await read(objectKey, false), bytes);
});

test('a generated video of a person is sealed; one without an owner is kept as it is', async () => {
    const { uploadForOwner } = require('../../stores/storage/ownerUpload.mts');
    const bytes = Buffer.from(`video ${SECRET}`);
    await uploadForOwner(storage, 'omar', { key: 'users/omar/videos/a.mp4', buffer: bytes, contentType: 'video/mp4' });
    assert.strictEqual((await read('users/omar/videos/a.mp4', true)).subarray(0, 4).toString('ascii'), 'BFE2');
    assert.deepStrictEqual(await read('users/omar/videos/a.mp4', false), bytes);
    await uploadForOwner(storage, 'anonymous', { key: 'users/anonymous/videos/b.mp4', buffer: bytes, contentType: 'video/mp4' });
    assert.deepStrictEqual(await read('users/anonymous/videos/b.mp4', true), bytes);
});
