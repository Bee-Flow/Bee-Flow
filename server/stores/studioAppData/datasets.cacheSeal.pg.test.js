// @typecheck
/**
 * App Studio data kept beside the tables is sealed under the app's scope `a`, on a real Postgres (PGlite) with the real
 * stores and scope keys: the record values a record trigger carries (studio_app_record_events.row_before/after,
 * ./recordEvents.mts) and the memoised result of a dataset (studio_app_dataset_cache.result, ./datasetCacheSeal.mts)
 * are never in their table in clear, and their readers get them back. A cache row from before (in clear) is a miss.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/datasets.cacheSeal.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'studio-cache-seal-test-master-key-0123456789ab';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');

const SECRET = 'customer-iban-NL00TEST0123456789';
/** @type {string} */ let appId;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-c', name: 'org-c' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'cleo', username: 'cleo', email: 'cleo@apps.test', passwordHash: 'x', role: 'user', organizationId: 'org-c', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-c'`);
    await require('../scopeKeyStore.mts').initDB();
    await require('../studioAppStore').initDB();
    await require('./schema').initDB();
    appId = 'app_ledger';
    await pg.query(`INSERT INTO studio_apps (id, user_id, organization_id, name) VALUES ($1, 'cleo', 'org-c', 'Ledger')`, [appId]);
}, { timeout: 120_000 });
after(close);

test('a dataset result is sealed in the cache and read back; a row in clear is a miss', async () => {
    const datasets = require('./datasets');
    const ds = await datasets.createDataset(appId, 'cleo', { name: 'All' });
    await datasets.putCache(ds.id, { viewerScopeKey: 'v', paramsHash: 'p', dataVersion: 1, result: { rows: [{ iban: SECRET }] }, rowCount: 1 });
    const raw = (await pg.query('SELECT result::text AS r FROM studio_app_dataset_cache WHERE dataset_id = $1', [ds.id])).rows[0];
    assert.match(raw.r, /^"e2\.a:/);
    assert.ok(!raw.r.includes(SECRET));
    assert.deepStrictEqual((await datasets.getCache(ds.id, 'v', 'p', 1))?.result, { rows: [{ iban: SECRET }] });

    await pg.query(`UPDATE studio_app_dataset_cache SET result = $2::jsonb WHERE dataset_id = $1`, [ds.id, JSON.stringify({ rows: [] })]);
    assert.strictEqual(await datasets.getCache(ds.id, 'v', 'p', 1), null);
});

test('the record values of a delivery are sealed in the outbox and read back', async () => {
    const { recordEventStore } = require('./recordEvents.mts');
    const events = recordEventStore();
    const out = await events.add([{
        appId, triggerId: 't1', tableId: 'tbl', event: 'update', rowId: 'r1',
        before: { iban: 'old' }, after: { iban: SECRET }, writerKind: 'user', writerKey: 'k', depth: 0, causeTriggerId: null,
    }], Date.now(), 0);
    assert.strictEqual(out.written, 1);
    const raw = (await pg.query('SELECT seq, row_before::text AS b, row_after::text AS a FROM studio_app_record_events WHERE app_id = $1', [appId])).rows[0];
    assert.match(raw.a, /^"e2\.a:/);
    assert.ok(!raw.a.includes(SECRET) && !raw.b.includes('old'));
    const claimed = await events.claim(Number(raw.seq), Date.now());
    assert.deepStrictEqual(claimed?.after, { iban: SECRET });
    assert.deepStrictEqual(claimed?.before, { iban: 'old' });
});
