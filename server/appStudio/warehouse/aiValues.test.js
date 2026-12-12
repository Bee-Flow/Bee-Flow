'use strict';

/**
 * aiValues.mts on PGlite: the owner's opt-in per source or table, which counts only while its
 * author owns the app, and goes with the app.
 *
 * Run: cd server && node --test appStudio/warehouse/aiValues.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { WAREHOUSE_CORE_DDL } = require('../../stores/studioAppData/warehouseSchema.mts');
const { makeAiValueStore } = require('./aiValues.mts');

const { pg, close } = usePglitePool();
const run = (sql, params) => pg.query(sql, params);
const store = makeAiValueStore(run);

before(async () => {
    await run('CREATE TABLE IF NOT EXISTS studio_apps (id TEXT PRIMARY KEY, user_id TEXT)');
    for (const ddl of WAREHOUSE_CORE_DDL) await run(ddl);
    await run(`INSERT INTO studio_apps (id, user_id) VALUES ('app1', 'owner'), ('app2', 'owner')`);
});
after(close);

test('on, off, and only the author\'s entries count', async () => {
    await store.setOptIn('app1', 'src_a', 'owner', true);
    await store.setOptIn('app1', 'tbl_b', 'former-owner', true);
    assert.deepEqual([...await store.optedInIds('app1', 'owner')], ['src_a']);
    assert.deepEqual([...await store.optedInIds('app2', 'owner')], [], 'per app');
    await store.setOptIn('app1', 'tbl_b', 'owner', true);
    assert.deepEqual([...await store.optedInIds('app1', 'owner')].sort(), ['src_a', 'tbl_b'], 'the new owner turns it on again');
    await store.setOptIn('app1', 'src_a', 'owner', false);
    assert.deepEqual([...await store.optedInIds('app1', 'owner')], ['tbl_b']);
});

test('the entries go with the app', async () => {
    await store.setOptIn('app2', 'src_c', 'owner', true);
    await run(`DELETE FROM studio_apps WHERE id = 'app2'`);
    assert.deepEqual((await run(`SELECT * FROM studio_app_wh_ai_values WHERE app_id = 'app2'`)).rows, []);
});
