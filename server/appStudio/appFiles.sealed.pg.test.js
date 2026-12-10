// @typecheck
/**
 * The files of an App Studio app are sealed in storage under the app's scope `a`, on a real Postgres (PGlite) with the
 * real stores, scope keys and local-disk storage: an uploaded asset, a file a step generates and a mailbox attachment
 * are never on disk in clear, and the readers get them back as they were.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appFiles.sealed.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'studio-files-seal-test-master-key-0123456789';
delete process.env.RUSTFS_ENDPOINT;
const fs = require('node:fs');
const path = require('node:path');
process.env.STORAGE_LOCAL_ROOT = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'studio-files-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../boot/lateBoundPorts');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../stores/userStore');
const storage = require('../stores/storageStore');

const SECRET = 'invoice-total-for-dana-4711';
const app = { id: 'app_files', userId: 'fay', organizationId: 'org-f' };

/** @param {string} key @param {boolean} [raw] */
const read = async (key, raw = false) => {
    const parts = [];
    const res = raw ? await storage.streamStoredFile(key) : await storage.streamFile(key);
    for await (const c of res.stream) parts.push(c);
    return Buffer.concat(parts);
};

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-f', name: 'org-f' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'fay', username: 'fay', email: 'fay@apps.test', passwordHash: 'x', role: 'user', organizationId: 'org-f', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-f'`);
    await require('../stores/scopeKeyStore.mts').initDB();
    await require('../stores/studioAppStore').initDB();
    await require('../stores/studioAppData/schema').initDB();
    await pg.query(`INSERT INTO studio_apps (id, user_id, organization_id, name) VALUES ($1, 'fay', 'org-f', 'Files')`, [app.id]);
    await storage.init();
}, { timeout: 120_000 });
after(close);

test('an uploaded asset is sealed on disk and streams back as it was', async () => {
    const { storeAsset } = require('./appAssetStore.mts');
    const bytes = Buffer.from(`logo ${SECRET}`);
    const view = await storeAsset(app, bytes, 'image/png');
    const key = storage.buildStudioAppAttachmentKey(app.userId, app.id, require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
    const stored = await read(key, true);
    assert.strictEqual(stored.subarray(0, 4).toString('ascii'), 'BFE2');
    assert.ok(!stored.includes(Buffer.from(SECRET)));
    assert.deepStrictEqual(await read(key), bytes);
    assert.strictEqual(view.size, bytes.length);
});

test('a file a step generates is sealed on disk and streams back as it was', async () => {
    const { storeStudioAttachment } = require('./actionExecutor/shared');
    const buffer = Buffer.from(`report ${SECRET}`);
    const out = await storeStudioAttachment({ app, step: {}, ctx: {}, scope: {}, buffer, contentType: 'text/plain', fileName: 'report.txt' });
    assert.ok(out.ok, JSON.stringify(out));
    const key = storage.buildStudioAppAttachmentKey(app.userId, app.id, require('node:crypto').createHash('sha256').update(buffer).digest('hex'));
    assert.ok(!(await read(key, true)).includes(Buffer.from(SECRET)));
    assert.deepStrictEqual(await read(key), buffer);
});
