/**
 * The encryption tier switched on after folders were connected (stores/driveConnectionsBackfill.mts, run by the
 * organisation's "Encrypt existing data" backfill): plaintext labels and paths are sealed under the owner's key, the
 * plain lookup key becomes the keyed hash, the rows still read and still deduplicate, a run is idempotent, another
 * organisation's rows are untouched, and zero-knowledge rows count as noKey.
 *
 * Run: cd server && node --test stores/driveConnectionsBackfill.pg.test.js
 */

'use strict';

const { backfillDriveConnections } = require('./driveConnectionsBackfill.mts');
const { makeEnv } = require('./encryptionBackfillEnv');
const { RUNNERS } = require('./encryptionBackfill');
const { makeDriveConnectionStore } = require('./driveConnections.mts');
const { DRIVE_CONNECTIONS_DDL } = require('./ddl/drive-connections-2026-12.js');
const content = require('./lib/documentCrypto');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const { pg, db } = pgliteDb();
const store = makeDriveConnectionStore(db, { crypto: content });
const ROOT = crypto.randomBytes(32);
const original = { ...content.keySources };
const tier = (name) => {
    content.keySources.policy = async () => (name === 'none' ? { enabled: false, tier: 'none' } : { enabled: true, tier: name });
    content.keySources.userKey = async () => ROOT;
};
const NO_CAPS = { maxPerUser: 0, maxPerOrg: 0 };

let n = 0;
const row = (over = {}) => {
    n += 1;
    return { id: `dc_${String(n).padStart(3, '0')}`, organizationId: 'org_a', userId: 'ann', provider: 'nextcloud', kind: 'own', locationId: null,
        target: { path: `/Client ${n}`, fileId: String(n) }, label: `Client ${n}`, access: 'read', ncInstanceId: null, ...over };
};

/** One backfill pass for an organisation, on the PGlite rows. */
async function runFor(orgId) {
    const deps = {
        getAll: async (sql, params) => (await db.query(sql, params)).rows,
        run: (sql, params) => db.query(sql, params),
        contentCrypto: content,
    };
    const env = makeEnv(orgId, 'driveConnections', {}, deps, { enabled: true, tier: 'managed', scope: {} });
    await backfillDriveConnections(env);
    return env.stats;
}

before(async () => { for (const sql of DRIVE_CONNECTIONS_DDL) await pg.exec(sql); });
afterEach(async () => { Object.assign(content.keySources, original); await pg.query('DELETE FROM drive_connections'); });
after(async () => { await pg.close(); });

test('the runner is registered with the organisation backfill', () => {
    assert.strictEqual(typeof RUNNERS.driveConnections, 'function');
});

test('rows from before encryption are sealed, read back, keep deduplicating, and a second run changes nothing', async () => {
    tier('none');
    const nc = row();
    const od = row({ provider: 'onedrive', target: { driveId: 'd1', itemId: 'i1' }, label: 'Client OneDrive' });
    const other = row({ organizationId: 'org_b', userId: 'zed' });
    for (const r of [nc, od, other]) await store.create(r, NO_CAPS);
    const { rows: before } = await pg.query('SELECT label, target_path, target_key FROM drive_connections WHERE id = $1', [nc.id]);
    assert.strictEqual(before[0].label, nc.label, 'plain while the organisation has no encryption');
    assert.ok(before[0].target_key.startsWith('p:'));

    tier('managed');
    const stats = await runFor('org_a');
    assert.deepStrictEqual(stats, { encrypted: 2, skipped: 0, noKey: 0, failed: 0 });
    const { rows } = await pg.query('SELECT * FROM drive_connections WHERE organization_id = $1', ['org_a']);
    for (const r of rows) {
        assert.ok(!JSON.stringify(r).includes('Client'), 'no readable label or path at rest');
        assert.ok(!r.target_key.startsWith('p:'));
    }
    const [read] = (await store.listForUser('ann', 'org_a')).filter((c) => c.provider === 'nextcloud');
    assert.strictEqual(read.label, nc.label);
    assert.strictEqual(read.target.path, nc.target.path);
    const dup = await store.create({ ...row(), target: { path: nc.target.path } }, NO_CAPS);
    assert.strictEqual(dup.duplicate.id, nc.id, 'the keyed hash finds the sealed row');
    const { rows: untouched } = await pg.query('SELECT label FROM drive_connections WHERE organization_id = $1', ['org_b']);
    assert.strictEqual(untouched[0].label, other.label, 'another organisation is not this run');
    assert.deepStrictEqual(await runFor('org_a'), { encrypted: 0, skipped: 2, noKey: 0, failed: 0 });
});

test('zero knowledge: no session key in a background run, so the row counts as noKey and stays as it was', async () => {
    tier('none');
    const r = row();
    await store.create(r, NO_CAPS);
    tier('zk');
    assert.deepStrictEqual(await runFor('org_a'), { encrypted: 0, skipped: 0, noKey: 1, failed: 0 });
    const { rows } = await pg.query('SELECT label FROM drive_connections WHERE id = $1', [r.id]);
    assert.strictEqual(rows[0].label, r.label);
});
