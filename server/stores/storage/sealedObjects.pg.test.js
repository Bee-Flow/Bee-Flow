// @typecheck
/**
 * Chat files are sealed in storage under the person's own key (./sealedObjects.mts), on a real Postgres (PGlite)
 * with the real scope keys and local-disk storage: the original of an uploaded file and the full text of a large
 * extraction are never on disk in clear, and the readers get them back as they were.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/storage/sealedObjects.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'sealed-objects-test-master-key-0123456789abcdef';
delete process.env.RUSTFS_ENDPOINT;
const fs = require('node:fs');
const path = require('node:path');
process.env.STORAGE_LOCAL_ROOT = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'sealed-objects-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../boot/lateBoundPorts'); // installs the codec of sealed storage objects
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const storage = require('../storageStore');

const SECRET = 'salary-review-of-dana-4711';

/** The bytes as stored (a sealed object still sealed). @param {string} key */
const stored = async (key) => {
    const parts = [];
    for await (const c of (await storage.streamStoredFile(key)).stream) parts.push(c);
    return Buffer.concat(parts);
};

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-s', name: 'org-s' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'sam', username: 'sam', email: 'sam@files.test', passwordHash: 'x', role: 'user', organizationId: 'org-s', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-s'`);
    await require('../scopeKeyStore.mts').initDB();
    await storage.init();
}, { timeout: 120_000 });
after(close);

test('the original of a chat upload is sealed on disk and served back as it was', async () => {
    const { uploadOriginal } = require('../../usecases/ai/directChat/attachmentUpload');
    const doc = Buffer.from(`report ${SECRET}`);
    const out = await uploadOriginal({ userId: 'sam', filename: () => 'report.txt', buffer: () => doc, contentType: 'text/plain', label: 'file' });
    assert.ok(out, 'the original was kept');
    const raw = await stored(out.key);
    assert.strictEqual(raw.subarray(0, 4).toString('ascii'), 'BFE2');
    assert.ok(!raw.includes(Buffer.from(SECRET)));
    const parts = [];
    for await (const c of (await storage.streamFile(out.key)).stream) parts.push(c);
    assert.deepStrictEqual(Buffer.concat(parts), doc);
});

test('the full text of a large extraction is sealed on disk and loads back', async () => {
    const { persistExtractedText, loadExtractedText } = require('../../core/documents/extractedTextStore');
    const text = `${SECRET} `.repeat(3000);
    const out = await persistExtractedText(text, 'sam', 'big.pdf');
    assert.ok(out.extractionKey);
    assert.ok(!(await stored(String(out.extractionKey))).includes(Buffer.from(SECRET)));
    assert.strictEqual(await loadExtractedText(String(out.extractionKey)), text);
});
