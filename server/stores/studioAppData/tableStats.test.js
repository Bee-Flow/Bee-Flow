// @typecheck
/**
 * The data versions and row counts of an app's tables (./rowCounts.js) in their own table,
 * studio_app_table_stats, on a real Postgres (PGlite behind db.js's pool).
 *
 * What must hold:
 *   • a write, a sync or an import bumping these never writes or locks the model row, so a
 *     model save does not wait for a running load (and the reverse);
 *   • the maps on studio_app_data_meta move once into the new table, and getDataModel hands back
 *     the same shape as before;
 *   • everything stays owner-scoped.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/tableStats.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const db = require('../../db');
const appStore = require('../studioAppStore');
const store = require('../studioAppDataStore');
const { TABLE_STATS_MOVE } = require('./tableStatsSchema.mts');

/** Every statement that reaches the pool, while `recording` is on. */
const seen = /** @type {string[]} */ ([]);
let recording = false;
const record = (/** @type {Function} */ fn) => (/** @type {unknown[]} */ ...args) => {
    if (recording) seen.push(String(args[0]));
    return fn(...args);
};
const realQuery = db.pool.query;
const realConnect = db.pool.connect;
db.pool.query = /** @type {any} */ (record(realQuery));
db.pool.connect = /** @type {any} */ (async () => {
    const c = await realConnect();
    return { ...c, query: record(c.query), release: () => c.release() };
});

const MODEL = { modelVersion: 1, tables: [], roles: [], roleMapping: { default: 'app', byGroup: {} } };

test.before(async () => {
    await appStore.initDB();
    await store.initDB();
    await pg.query("INSERT INTO studio_apps (id, user_id, name) VALUES ('app-a', 'alice', 'A'), ('app-old', 'alice', 'Old'), ('app-b', 'bob', 'B')");
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version) VALUES ('app-a', 'alice', $1::jsonb, 1)`, [JSON.stringify(MODEL)]);
});
test.after(close);

test('a bump of a data version or a row count never writes or locks the model row', async () => {
    seen.length = 0;
    recording = true;
    try {
        assert.equal(await store.bumpDataVersion('app-a', 'people', 'alice'), 1);
        assert.equal(await store.bumpDataVersion('app-a', 'people', 'alice'), 2);
        assert.deepEqual(await store.setRowCount('app-a', 'people', 10, 'alice'), { people: 10 });
        assert.deepEqual(await store.bumpRowCount('app-a', 'people', -3, 'alice'), { people: 7 });
        assert.deepEqual(await store.getRowCounts('app-a', 'alice'), { people: 7 });
    } finally { recording = false; }
    assert.ok(seen.length > 0, 'the statements were seen');
    for (const sql of seen) {
        assert.doesNotMatch(sql, /UPDATE\s+studio_app_data_meta/i, 'no write on the model row');
        assert.doesNotMatch(sql, /FOR\s+(UPDATE|SHARE|NO KEY UPDATE|KEY SHARE)/i, 'no lock on any row');
    }
    const meta = await store.getDataModel('app-a', 'alice');
    assert.deepEqual([meta?.dataVersions, meta?.rowCounts], [{ people: 2 }, { people: 7 }], 'getDataModel hands back the same maps');
});

test('the model row stays free while a load holds its stats row: a save does not wait', async () => {
    // One connection, so the overlap is made by hand: a load's bumps are open in a transaction
    // (as a load holds them until its batch commits) and we look at what it holds on the model
    // table. With the old maps on the model row it held a row lock there (FOR UPDATE, then an
    // UPDATE), and a model save queued behind it.
    await pg.query('BEGIN');
    try {
        await store.bumpDataVersion('app-a', 'people', 'alice');
        await store.bumpRowCount('app-a', 'people', 1, 'alice');
        const locks = await pg.query(`SELECT l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
            WHERE c.relname = 'studio_app_data_meta' AND l.pid = pg_backend_pid()`);
        assert.deepEqual(locks.rows.map((r) => r.mode).filter((m) => m !== 'AccessShareLock'), [],
            'only a plain read of the model table, which a save never waits for');
    } finally {
        await pg.query('ROLLBACK');
    }
});

test('everything stays owner-scoped: another user bumps nothing and reads nothing', async () => {
    assert.equal(await store.bumpDataVersion('app-a', 'people', 'bob'), null);
    assert.equal(await store.setRowCount('app-a', 'people', 99, 'bob'), null);
    assert.equal(await store.bumpRowCount('app-a', 'people', 5, 'bob'), null);
    assert.deepEqual(await store.getRowCounts('app-a', 'bob'), {});
    assert.equal(await store.recountRows('app-a', 'bob', [{ key: 'people', fields: [] }]), null);
    assert.equal(await store.bumpDataVersion('app-b', 'people', 'alice'), null, 'an app without a model row of this owner');
    assert.deepEqual(await store.getRowCounts('app-a', 'alice'), { people: 7 });
});

test('a recount drops a table no longer in the model from the counts, and keeps its data version', async () => {
    await store.setRowCount('app-a', 'gone', 4, 'alice');
    await store.bumpDataVersion('app-a', 'gone', 'alice');
    const counts = await store.recountRows('app-a', 'alice', [{ key: 'people', fields: [] }]);
    assert.deepEqual(counts, { people: 0 }, 'a table the engine cannot count counts 0');
    const meta = await store.getDataModel('app-a', 'alice');
    assert.deepEqual(meta?.rowCounts, { people: 0 });
    assert.equal(meta?.dataVersions.gone, 1, 'a table of that key coming back never matches an old cached read');
});

test('the maps on the model row move once into the stats table, and the move is safe to run again', async () => {
    await pg.query(`INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version, data_versions, row_counts)
        VALUES ('app-old', 'alice', $1::jsonb, 1, '{"orders": 6, "lines": "x"}'::jsonb, '{"orders": 12, "notes": 3}'::jsonb)`, [JSON.stringify(MODEL)]);
    await pg.query(TABLE_STATS_MOVE);
    await pg.query(TABLE_STATS_MOVE);
    const stats = await pg.query(`SELECT table_key, data_version::int AS v, row_count::int AS n FROM studio_app_table_stats WHERE app_id = 'app-old' ORDER BY table_key`);
    assert.deepEqual(stats.rows, [
        { table_key: 'lines', v: 0, n: null },
        { table_key: 'notes', v: 0, n: 3 },
        { table_key: 'orders', v: 6, n: 12 },
    ]);
    const old = await pg.query(`SELECT data_versions, row_counts FROM studio_app_data_meta WHERE app_id = 'app-old'`);
    assert.deepEqual([old.rows[0].data_versions, old.rows[0].row_counts], [{}, {}], 'the maps on the model row are empty');
    const meta = await store.getDataModel('app-old', 'alice');
    assert.deepEqual([meta?.dataVersions, meta?.rowCounts], [{ orders: 6 }, { notes: 3, orders: 12 }]);
});
