'use strict';

/**
 * A full load with `deletes: 'reconcile'` (reconcile.mts) on the real Postgres app engine (PGlite):
 * the rows the source no longer has get a tombstone, a later load that sees them clears it, a run
 * killed in the middle still marks exactly the rows it did not see, and the delete guard stops a
 * source that suddenly answers with far fewer rows.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/reconcile.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, withEnv } = require('./warehouseApp.testkit');
const { runLoadJob } = require('./loadRun.mts');
const { seenTableOf } = require('./reconcile.mts');

const wh = useWarehouseApp(test);
const BASE = wh.model;
const RECONCILE = { ...BASE, connectors: BASE.connectors.map((c) => ({ ...c, load: { ...c.load, deletes: 'reconcile' } })) };

test.beforeEach(() => { wh.model = RECONCILE; });
test.after(() => { wh.model = BASE; });

const load = (jobId, pages, guard) => runLoadJob(wh.job(jobId), wh.ctx(), wh.loadDeps(wh.pagedSource(pages, 10), guard));
const tombstones = async () => (await wh.query(`SELECT "_bf_key" FROM "contacts_raw" WHERE "_bf_deleted_at" IS NOT NULL ORDER BY "_bf_key"`)).map((r) => r._bf_key);
const seenTables = async () => (await wh.query(`SELECT relname FROM pg_catalog.pg_class WHERE relkind = 'r' AND relname LIKE '\\_bf\\_seen\\_%'
    AND relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema())`)).length;

test('rows the source no longer has get a tombstone; a load that sees them again clears it', async () => {
    await wh.open();
    assert.equal((await load('11', 10)).status, 'done');
    const versions = wh.versions;
    const second = await load('12', 9);
    assert.equal(second.status, 'done');
    assert.equal(second.deleted, 10);
    assert.deepEqual(await tombstones(), Array.from({ length: 10 }, (_x, i) => `k${String(90 + i).padStart(5, '0')}`));
    assert.ok(wh.versions > versions, 'marking rows changes the data version');
    assert.equal((await wh.rows()).length, 100, 'a tombstone keeps the row');
    assert.equal(await seenTables(), 0, 'the seen keys are dropped when the run ends');

    const third = await load('13', 10);
    assert.equal(third.deleted, 0);
    assert.deepEqual(await tombstones(), [], 'the rows are live again');
});

test('a run killed in the middle goes on and marks exactly the rows it did not see', async () => {
    await wh.open();
    await withEnv({ STUDIO_WH_CHUNK_ROWS: '4' }, async () => {
        await load('21', 10);
        const killed = await load('22', 8, wh.guard({ crashAt: 5 }));
        assert.equal(killed.status, 'failed', 'the kill ends that attempt');
        assert.equal(await seenTables(), 1, 'the keys seen before the kill are kept for the rest of the run');
        const resumed = await runLoadJob(wh.job('22', { attempt: 2, counts: killed }), wh.ctx(), wh.loadDeps(wh.pagedSource(8, 10)));
        assert.equal(resumed.status, 'done');
        assert.equal(resumed.deleted, 20);
    });
    assert.equal((await tombstones()).length, 20);
    assert.equal(await seenTables(), 0);
});

test('the delete guard stops a source that suddenly has far fewer rows, and names the value that allows it', async () => {
    await wh.open();
    await load('31', 10);
    const cut = await load('32', 3);
    assert.equal(cut.status, 'failed');
    assert.equal(cut.errorCode, 'delete_guard');
    assert.match(cut.error, /70 of the 100 rows.*STUDIO_WH_DELETE_GUARD_PERCENT \(50%\)/);
    assert.deepEqual(await tombstones(), [], 'nothing was marked');
    assert.equal(await seenTables(), 0);
    await withEnv({ STUDIO_WH_DELETE_GUARD_PERCENT: '0' }, async () => {
        assert.equal((await load('33', 3)).deleted, 70, '0 turns the guard off');
    });
});

test('a run cut short by maxPages marks nothing, and neither does the run that goes on from it', async () => {
    await wh.open();
    await load('51', 10);
    wh.model = { ...RECONCILE, connectors: RECONCILE.connectors.map((c) => ({ ...c, load: { ...c.load, paging: { kind: 'page', param: 'page', maxPages: 3 } } })) };
    await withEnv({ STUDIO_WH_DELETE_GUARD_PERCENT: '0' }, async () => {
        const cut = await load('52', 5);
        assert.deepEqual([cut.status, cut.truncated, cut.deleted], ['done', true, 0]);
        const rest = await load('53', 5);
        assert.deepEqual([rest.status, rest.truncated, rest.deleted], ['done', undefined, 0], 'it did not read the first pages, so it cannot know what is gone');
    });
    assert.deepEqual(await tombstones(), []);
    assert.equal(await seenTables(), 0);
});

test('a reconcile run that fails for good keeps no seen keys, and a load drops those of runs no longer queued or running', async () => {
    await wh.open();
    await load('61', 3);
    const broken = await runLoadJob(wh.job('62'), wh.ctx(), wh.loadDeps(async (page) => {
        if (page !== null) throw new Error('the source broke');
        return { rows: [], next: '1' };
    }));
    assert.deepEqual([broken.status, broken.errorCode], ['failed', 'load_failed']);
    assert.equal(await seenTables(), 0, 'the failed run dropped its seen keys');
    await load('63', 3, wh.guard({ crashAt: 1 }));
    assert.equal(await seenTables(), 1, 'a killed run leaves its seen keys (the queue may claim it again)');
    wh.live = ['63'];
    await load('64', 3);
    assert.equal(await seenTables(), 1, 'a run the queue still has keeps them');
    wh.live = [];
    await load('65', 3);
    assert.equal(await seenTables(), 0, 'once the queue ended it, the next load drops them');
});

test('a load without reconcile marks nothing and keeps no seen keys', async () => {
    await wh.open();
    wh.model = BASE;
    await load('41', 10);
    const second = await load('42', 2);
    assert.equal(second.status, 'done');
    assert.equal(second.deleted, 0);
    assert.deepEqual(await tombstones(), []);
    assert.equal(await seenTables(), 0);
    assert.equal(seenTableOf('42'), '_bf_seen_42');
});
