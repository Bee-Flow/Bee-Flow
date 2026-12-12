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
