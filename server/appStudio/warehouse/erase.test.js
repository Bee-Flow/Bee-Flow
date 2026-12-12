'use strict';

/**
 * The erase register (erase.mts) and the quota families (quota.mts): THE PHASE GATE fails on a
 * warehouse copy in an app's schema that no entry claims, a personal copy without an erase path
 * cannot register, and every warehouse table counts in the warehouse's quota, never the app's.
 *
 * Run: cd server && node --test appStudio/warehouse/erase.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { phaseGateFindings, registerCopy, registeredCopies, assertRegisteredTable } = require('./erase.mts');
const { HIDDEN_TABLE_DDL } = require('./hiddenTables.mts');
const { familyOf, schemaUsage, assertWarehouseBytes, WarehouseQuotaError } = require('./quota.mts');

const MODEL = {
    tables: [
        { id: 'tbl_raw001', key: 'orders_raw', layer: 'raw', fields: [] },
        { id: 'tbl_app001', key: 'customers', fields: [] },
    ],
};

test('the phase gate: every warehouse table of the schema is a registered copy', () => {
    const schema = ['customers', 'orders_raw', ...Object.keys(HIDDEN_TABLE_DDL), '_bf_seen_42'];
    assert.deepEqual(phaseGateFindings(schema, MODEL), []);
});

test('the phase gate fails on a copy that did not register, and names it', () => {
    assert.deepEqual(phaseGateFindings(['customers', 'orders_raw', '_bf_cache_orders', '_bf_mirror_tbl_x', '_bf_removed_tbl_x'], MODEL), ['_bf_cache_orders', '_bf_mirror_tbl_x']);
    assert.throws(() => assertRegisteredTable('_bf_cache_orders'), /register it in the erase register/);
});

test('a personal copy needs an erase path, a copy in the schema says which tables are its, each name once', () => {
    assert.throws(() => registerCopy({ name: 'x_personal', owner: 't', where: 'core', personal: true, retention: { reason: 'r' } }), /no erase path/);
    assert.throws(() => registerCopy({ name: 'x_schema', owner: 't', where: 'app_schema', personal: false, retention: { reason: 'r' } }), /does not say which tables/);
    assert.throws(() => registerCopy({ name: 'raw', owner: 't', where: 'core', personal: false, retention: { reason: 'r' } }), /registered twice/);
    for (const c of registeredCopies()) {
        assert.ok('env' in c.retention || c.retention.reason, `${c.name} says how long it is kept`);
        if (c.personal) assert.equal(typeof c.eraseKeys, 'function', `${c.name} has an erase path`);
    }
});

test('a raw table and every _bf_ table count in the warehouse; the app tables in the app', async () => {
    assert.equal(familyOf('orders_raw', MODEL), 'warehouse');
    assert.equal(familyOf('_bf_seed_tbl_app001', MODEL), 'warehouse');
    assert.equal(familyOf('customers', MODEL), 'app');
    const query = async () => ({ rows: [{ name: 'customers', bytes: 100 }, { name: 'orders_raw', bytes: 5000 }, { name: '_bf_rejects', bytes: 300 }] });
    const usage = await schemaUsage({ id: 'a', userId: 'u' }, MODEL, { query });
    assert.deepEqual([usage.appBytes, usage.warehouseBytes], [100, 5300]);
});

test('a warehouse at its byte cap stops with a sentence that names the env value (per app and per organisation)', async () => {
    const stored = [];
    const deps = (other) => ({
        query: async () => ({ rows: [{ name: 'orders_raw', bytes: 5000 }] }),
        getModel: async () => MODEL,
        orgWarehouseBytes: async () => other,
        storeAppBytes: async (appId, orgId, bytes) => { stored.push([appId, orgId, bytes]); },
    });
    const app = { id: 'a', userId: 'u', organizationId: 'org-1' };
    const env = { app: process.env.STUDIO_WH_MAX_DB_BYTES, org: process.env.STUDIO_WH_MAX_DB_BYTES_PER_ORG };
    try {
        process.env.STUDIO_WH_MAX_DB_BYTES = '4000';
        await assert.rejects(assertWarehouseBytes(app, MODEL, deps(0)), (e) => e instanceof WarehouseQuotaError && /STUDIO_WH_MAX_DB_BYTES\)/.test(e.message));
        process.env.STUDIO_WH_MAX_DB_BYTES = '0';
        process.env.STUDIO_WH_MAX_DB_BYTES_PER_ORG = '8000';
        await assert.rejects(assertWarehouseBytes(app, MODEL, deps(4000)), /STUDIO_WH_MAX_DB_BYTES_PER_ORG/);
        assert.equal((await assertWarehouseBytes(app, MODEL, deps(1000))).warehouseBytes, 5000);
        assert.deepEqual(stored.at(-1), ['a', 'org-1', 5000], 'the app\'s warehouse bytes are kept for the organisation sum');
    } finally {
        for (const [k, v] of [['STUDIO_WH_MAX_DB_BYTES', env.app], ['STUDIO_WH_MAX_DB_BYTES_PER_ORG', env.org]]) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    }
});

test('erasing a person by value: the keyed subject hash takes their rejects and keeps them out, and every registered copy erases them by key and by the value', async (t) => {
    const before = process.env.MASTER_ENCRYPTION_KEY;
    process.env.MASTER_ENCRYPTION_KEY = before || 'erase-test-master-key-0123456789abcdef0123456789';
    const { pg, db } = require('../../testUtils/pgliteDb').pgliteDb();
    t.after(async () => { await pg.close(); if (before === undefined) delete process.env.MASTER_ENCRYPTION_KEY; });
    const { eraseSubjectIn } = require('./erase.mts');
    const { ensureHiddenTables } = require('./hiddenTables.mts');
    const { subjectSuppressHash } = require('./rawRows.mts');
    // The app's statement runner: "?" placeholders, a list or an object as JSON.
    const run = async (sql, params = []) => {
        let n = 0;
        const r = await db.query(sql.replace(/\?/g, () => `$${++n}`), params.map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)));
        return { rows: r.rows, changes: r.rowCount };
    };
    await ensureHiddenTables(run);
    await pg.exec(`CREATE TABLE "orders_raw" ("_bf_key" TEXT PRIMARY KEY, email TEXT, amount INT);
        INSERT INTO "orders_raw" VALUES ('src_1', 'Anna@Example.test', 1), ('src_2', 'bram@example.test', 2);`);
    const hash = subjectSuppressHash('tbl_raw001', 'anna@example.test');
    // Two rejects of the person's row: one on another field (found by the keyed hash only), one on the subject field itself.
    await pg.query(`INSERT INTO "_bf_rejects" (run, table_id, row_key, field, cell_text, reason, subject_hashes) VALUES
        (1, 'tbl_raw001', 'src_9', 'amount', 'abc', 'not a number', $1::jsonb), (1, 'tbl_raw001', 'src_8', 'email', ' ANNA@example.test ', 'too long', NULL),
        (1, 'tbl_raw001', 'src_7', 'amount', 'xyz', 'not a number', NULL)`, [JSON.stringify([hash])]);
    // A copy that keeps rows without the source key, as the test data and the kept reports of an app's tests do.
    const seen = { keys: [], subjects: [] };
    registerCopy({
        name: 'probe_kept_values', owner: 'erase.test.js', where: 'app_schema', matches: () => false, personal: true, retention: { reason: 'test' },
        eraseKeys: async (_run, ctx) => { seen.keys.push([...ctx.keys]); return 0; },
        eraseSubject: async (_run, ctx) => { seen.subjects.push({ value: ctx.value, fields: [...ctx.fields] }); return 3; },
    });

    const table = { id: 'tbl_raw001', key: 'orders_raw', subjectFields: ['email'] };
    const out = await eraseSubjectIn(run, table, 'Anna@Example.test', [], { value: 'Anna@Example.test', fields: ['email'] });

    assert.deepEqual(out, { keys: 1, rows: 1, rejects: 2, other: 3 });
    assert.deepEqual((await pg.query('SELECT "_bf_key" FROM "orders_raw" ORDER BY 1')).rows.map((r) => r._bf_key), ['src_2'], 'the person\'s raw row goes');
    assert.deepEqual((await pg.query('SELECT row_key FROM "_bf_rejects" ORDER BY 1')).rows.map((r) => r.row_key), ['src_7'], 'both rejects of the person go, by the keyed hash and by the cell; another row\'s stays');
    const kept = (await pg.query('SELECT key_hash FROM "_bf_suppressed" WHERE table_id = $1', ['tbl_raw001'])).rows.map((r) => r.key_hash);
    assert.ok(kept.includes(hash), 'the keyed hash keeps the person out of later loads');
    assert.ok(!JSON.stringify(kept).toLowerCase().includes('anna'), 'the value itself is never kept');
    assert.deepEqual(seen.keys, [['src_1']], 'a registered copy erases the keys of the person\'s rows');
    assert.deepEqual(seen.subjects, [{ value: 'Anna@Example.test', fields: ['email'] }], 'and the person by their value');
});
