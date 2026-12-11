// @typecheck
/**
 * The boot conversion of stored files (./objectSealConversion.mts, migrations/storage-object-seal-2026-12.js) on a real
 * Postgres (PGlite) with the real stores, scope keys and local-disk storage: files uploaded in clear (an app file, a
 * run's file, a form upload, a chat file, an image) are sealed under the scope they belong to and still download; a
 * rerun has nothing left; a zero-knowledge owner's file is skipped and counted; an object over the size limit is
 * skipped and counted.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/storage/objectSealConversion.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'object-seal-conv-test-master-key-0123456789';
delete process.env.RUSTFS_ENDPOINT;
process.env.STORAGE_LOCAL_ROOT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'object-seal-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../boot/lateBoundPorts');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const automations = require('../automationStore');
const storage = require('../storageStore');

const SECRET = 'board-minutes-of-acme-4711';
/** @type {Record<string, Buffer>} */ const content = {};
/** @type {Record<string, string>} */ const keys = {};

/** @param {string} objectKey @param {boolean} raw */
const read = async (objectKey, raw) => {
    const parts = [];
    for await (const c of (await (raw ? storage.streamStoredFile(objectKey) : storage.streamFile(objectKey))).stream) parts.push(c);
    return Buffer.concat(parts);
};

/** @param {string} name @param {string} objectKey */
const putClear = async (name, objectKey) => {
    content[name] = Buffer.from(`${name} ${SECRET}`);
    keys[name] = objectKey;
    await storage.uploadFile(objectKey, content[name], 'text/plain');
};

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-v', name: 'org-v' }, { autoGrantTrial: false });
    await userStore.createOrganization({ id: 'org-z', name: 'org-z' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'vera', username: 'vera', email: 'vera@files.test', passwordHash: 'x', role: 'user', organizationId: 'org-v', groups: [] });
    await userStore.createUser({ id: 'zed', username: 'zed', email: 'zed@files.test', passwordHash: 'x', role: 'user', organizationId: 'org-z', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-v'`);
    await pg.query(`UPDATE organizations SET encryption_tier = 'zk' WHERE id = 'org-z'`);
    await require('../scopeKeyStore.mts').initDB();
    await require('../studioAppStore').initDB();
    await require('../studioAppData/schema').initDB();
    await require('../imageAssets.mts').initDB();
    for (const ddl of require('../agent/conversationFiles.mts').CONVERSATION_FILES_DDL) await pg.query(ddl);
    await storage.init();
}, { timeout: 120_000 });
after(close);

test('files in clear are sealed under their scope, still download, and a rerun has nothing left', async () => {
    await pg.query(`INSERT INTO studio_apps (id, user_id, organization_id, name) VALUES ('app_v', 'vera', 'org-v', 'V')`);
    const sha = 'a'.repeat(64);
    await putClear('app', storage.buildStudioAppAttachmentKey('vera', 'app_v', sha));
    await pg.query(`INSERT INTO studio_app_attachments (id, app_id, owner_user_id, sha256) VALUES ('att1', 'app_v', 'vera', $1)`, [sha]);

    const automation = await automations.createAutomation({ userId: 'vera', organizationId: 'org-v', title: 'A', definition: { nodes: [], edges: [] }, triggerType: 'manual' });
    const run = await automations.createRun({ automationId: automation.id, version: 1, userId: 'vera', triggerKind: 'manual' });
    await putClear('run', storage.buildAutomationFileKey('vera', automation.id, 'b'.repeat(64)));
    await automations.recordGeneratedFile({ runId: run.id, automationId: automation.id, storageKey: keys.run, filename: 'r.txt', mimeType: 'text/plain', size: 10, ttlMs: 3600_000 });

    const page = await automations.createFormPage(automation.id);
    await putClear('form', storage.buildAutomationFileKey('vera', automation.id, 'c'.repeat(64)));
    await automations.recordFormUpload(page.id, { storageKey: keys.form, filename: 'f.txt', mimeType: 'text/plain', size: 10 });

    await putClear('chat', 'users/vera/uploads/note.txt');
    await pg.query(`INSERT INTO conversation_files (conversation_id, storage_key) VALUES ('conv1', 'users/vera/uploads/note.txt')`);

    await putClear('image', 'users/vera/images/pic.txt');
    await pg.query(`INSERT INTO image_assets (id, user_id, organization_id, origin, storage_key, mime_type) VALUES ('img1', 'vera', 'org-v', 'uploaded', 'users/vera/images/pic.txt', 'text/plain')`);

    const { up } = require('../../migrations/storage-object-seal-2026-12');
    /** @type {number[]} */ const reported = [];
    const out = await up({ report: async (/** @type {number} */ n) => { reported.push(n); } });
    assert.strictEqual(out.converted, 5, JSON.stringify(out));
    assert.deepStrictEqual(reported, [0]);
    for (const name of Object.keys(content)) {
        const stored = await read(keys[name], true);
        assert.strictEqual(stored.subarray(0, 4).toString('ascii'), 'BFE2', name);
        assert.ok(!stored.includes(Buffer.from(SECRET)), name);
        assert.deepStrictEqual(await read(keys[name], false), content[name], name);
    }
    assert.strictEqual((await up({ report: async () => {} })).converted, 0, 'a rerun has nothing left');
});

test('a zero-knowledge owner\'s file waits in clear and is counted; an object over the limit is skipped and counted', async () => {
    await putClear('zk', 'users/zed/uploads/zk.txt');
    await pg.query(`INSERT INTO conversation_files (conversation_id, storage_key) VALUES ('conv2', 'users/zed/uploads/zk.txt')`);
    await putClear('big', 'users/vera/uploads/big.bin');
    content.big = Buffer.alloc(3000, 'x');
    await storage.uploadFile(keys.big, content.big, 'application/octet-stream');
    await pg.query(`INSERT INTO conversation_files (conversation_id, storage_key) VALUES ('conv3', 'users/vera/uploads/big.bin')`);
    process.env.STORAGE_SEAL_CONVERSION_MAX_MB = '0.001';
    // A zero-knowledge account that has no key yet and nobody signed in to give it one: the refusal of scopeSeal.
    const seal = require('../../security/scopeSeal.mts');
    const real = require('../../security/scopeMembership.mts').ensureScope;
    seal.__setEnsureScopeForTests(async (/** @type {any} */ scope) => (scope.id === 'zed' ? null : real(scope)));
    try {
        const { convertStorageObjects } = require('./objectSealConversion.mts');
        const out = await convertStorageObjects();
        assert.deepStrictEqual({ w: out.waiting, s: out.skipped, f: out.failed, c: out.converted }, { w: 1, s: 1, f: 0, c: 0 }, JSON.stringify(out));
        assert.strictEqual(out.remaining, 2);
    } finally {
        seal.__setEnsureScopeForTests(null);
        delete process.env.STORAGE_SEAL_CONVERSION_MAX_MB;
    }
    assert.deepStrictEqual(await read(keys.zk, true), content.zk);
    assert.deepStrictEqual(await read(keys.big, true), content.big);
});
