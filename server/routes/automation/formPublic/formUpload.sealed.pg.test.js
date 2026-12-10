// @typecheck
/**
 * A file a visitor uploads to an automation's form is sealed in storage under the automation's scope (its project, else
 * its owner), on a real Postgres (PGlite) with the real stores, scope keys and local-disk storage: the bytes on disk are
 * not the document, and the download of the upload still returns it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/automation/formPublic/formUpload.sealed.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'form-upload-seal-test-master-key-0123456789';
delete process.env.RUSTFS_ENDPOINT;
process.env.STORAGE_LOCAL_ROOT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'form-upload-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../../boot/lateBoundPorts');
const { usePglitePool } = require('../../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../../../stores/userStore');
const store = require('../../../stores/automationStore');
const storage = require('../../../stores/storageStore');

const SECRET = 'passport-number-NL4711-visitor';
/** @type {{ id: string, userId: string, projectId: null, organizationId: string }} */ let automation;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-u', name: 'org-u' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'uma', username: 'uma', email: 'uma@forms.test', passwordHash: 'x', role: 'user', organizationId: 'org-u', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-u'`);
    await require('../../../stores/scopeKeyStore.mts').initDB();
    const a = await store.createAutomation({ userId: 'uma', organizationId: 'org-u', title: 'Form', definition: { nodes: [], edges: [] }, triggerType: 'manual' });
    automation = { id: a.id, userId: 'uma', projectId: null, organizationId: 'org-u' };
    await storage.init();
}, { timeout: 120_000 });
after(close);

test('a form upload is sealed on disk and streams back as it was', async () => {
    const { storeUpload } = require('./page');
    const buffer = Buffer.from(`scan ${SECRET}`);
    const req = { file: { buffer, size: buffer.length, mimetype: 'text/plain', originalname: 'scan.txt' }, body: { field: 'doc' } };
    /** @type {{ status?: number, body?: any }} */ const out = {};
    const res = { status(/** @type {number} */ s) { out.status = s; return res; }, json(/** @type {any} */ b) { out.body = b; return res; } };
    const fields = [{ type: 'file', name: 'doc', maxSizeMb: 5 }];
    await storeUpload(/** @type {any} */ (req), /** @type {any} */ (res), { token: (await store.createFormPage(automation.id)).id, automation }, fields);
    assert.ok(out.body?.fileId, JSON.stringify(out));
    const row = (await pg.query('SELECT storage_key FROM automation_form_uploads WHERE id = $1', [out.body.fileId])).rows[0];
    const read = async (/** @type {boolean} */ raw) => {
        const parts = [];
        for await (const c of (await (raw ? storage.streamStoredFile(row.storage_key) : storage.streamFile(row.storage_key))).stream) parts.push(c);
        return Buffer.concat(parts);
    };
    const stored = await read(true);
    assert.strictEqual(stored.subarray(0, 4).toString('ascii'), 'BFE2');
    assert.ok(!stored.includes(Buffer.from(SECRET)));
    assert.deepStrictEqual(await read(false), buffer);
});
