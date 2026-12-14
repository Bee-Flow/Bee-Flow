'use strict';

/**
 * The table job store (tableJobs.mts) against a real Postgres (@electric-sql/pglite): one job per
 * table, its progress, its outcome, and what happens to a job the server stopped.
 *
 * Run: cd server && node --test stores/studioAppData/tableJobs.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { makeTableJobStore, TABLE_JOBS_DDL, HEARTBEAT_SECONDS, STALE_SECONDS } = require('./tableJobs.mts');

const { pg, close } = usePglitePool();

before(async () => {
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY, twin_of TEXT); INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2')");
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);      // running the schema again changes nothing
});
after(close);
beforeEach(() => pg.exec('DELETE FROM studio_app_table_jobs'));

const db = { query: (sql, params) => pg.query(sql, params) };

test('a job starts, reports its progress and ends with its counts', async () => {
    const store = makeTableJobStore(db);
    const id = await store.start('app-1', 'tbl_a', 'derive', 2500);
    assert.match(id, /^\d+$/);
    let job = await store.latest('app-1', 'tbl_a', 'derive');
    assert.deepEqual([job.jobId, job.status, job.rows, job.done, job.changed, job.errors, job.endedAt], [id, 'running', 2500, 0, 0, 0, null]);
    assert.match(String(job.startedAt), /^\d{4}-\d\d-\d\dT/);
    assert.equal(await store.beat(id, { done: 1000, changed: 400, errors: 2 }), true);
    job = await store.latest('app-1', 'tbl_a', 'derive');
    assert.deepEqual([job.status, job.done, job.changed, job.errors], ['running', 1000, 400, 2]);
    await store.finish(id, 'done', { done: 2500, changed: 900, errors: 3 });
    job = await store.latest('app-1', 'tbl_a', 'derive');
    assert.deepEqual([job.status, job.done, job.changed, job.errors, 'error' in job], ['done', 2500, 900, 3, false]);
    assert.match(String(job.endedAt), /^\d{4}-\d\d-\d\dT/);
});

test('one job per table: a second start answers null until the first has ended, other tables and apps go on', async () => {
    const store = makeTableJobStore(db);
    const first = await store.start('app-1', 'tbl_a', 'derive', 10);
    assert.equal(await store.start('app-1', 'tbl_a', 'derive', 10), null);
    assert.equal(await store.start('app-1', 'tbl_a', 'another', 10), null, 'whatever its kind');
    assert.ok(await store.start('app-1', 'tbl_b', 'derive', 10));
    assert.ok(await store.start('app-2', 'tbl_a', 'derive', 10));
    await store.finish(first, 'failed', { done: 3, changed: 1, errors: 0 }, 'The run stopped on an error.');
    assert.equal((await store.latest('app-1', 'tbl_a', 'derive')).error, 'The run stopped on an error.');
    assert.ok(await store.start('app-1', 'tbl_a', 'derive', 10));
});

test('a job the server stopped is marked interrupted on the next read or start, and its own beat then says stop', async () => {
    assert.ok(HEARTBEAT_SECONDS * 3 <= STALE_SECONDS, 'a running job beats several times within the window');
    const store = makeTableJobStore(db);
    const id = await store.start('app-1', 'tbl_a', 'derive', 100);
    await store.beat(id, { done: 40, changed: 4, errors: 0 });
    assert.equal((await store.latest('app-1', 'tbl_a', 'derive')).status, 'running', 'a fresh job stays');
    await pg.query(`UPDATE studio_app_table_jobs SET heartbeat_at = NOW() - INTERVAL '${STALE_SECONDS + 5} seconds' WHERE id = $1`, [id]);
    const job = await store.latest('app-1', 'tbl_a', 'derive');
    assert.deepEqual([job.status, job.done, job.changed], ['interrupted', 40, 4]);
    assert.ok(job.endedAt);
    assert.equal(await store.beat(id, { done: 50, changed: 5, errors: 0 }), false, 'the job is no longer the running one');
    await store.finish(id, 'done', { done: 100, changed: 9, errors: 0 });
    assert.equal((await store.latest('app-1', 'tbl_a', 'derive')).status, 'interrupted', 'a late finish does not rewrite it');

    const stale = await store.start('app-1', 'tbl_b', 'derive', 5);
    await pg.query(`UPDATE studio_app_table_jobs SET heartbeat_at = NOW() - INTERVAL '${STALE_SECONDS + 5} seconds' WHERE id = $1`, [stale]);
    const next = await store.start('app-1', 'tbl_b', 'derive', 5);
    assert.ok(next && next !== stale, 'a start clears the way too');
});

test('no job yet reads as null, and only the newest jobs of a table are kept', async () => {
    const store = makeTableJobStore(db);
    assert.equal(await store.latest('app-1', 'tbl_none', 'derive'), null);
    for (let i = 0; i < 25; i += 1) {
        const id = await store.start('app-1', 'tbl_a', 'derive', 1);
        await store.finish(id, 'done', { done: 1, changed: 0, errors: 0 });
    }
    const { rows } = await pg.query("SELECT COUNT(*)::int AS n FROM studio_app_table_jobs WHERE app_id = 'app-1' AND table_id = 'tbl_a'");
    assert.ok(rows[0].n <= 21, `kept ${rows[0].n}`);
});

test('a finished job keeps the rules hash it ran with; a running or failed one does not count', async () => {
    const store = makeTableJobStore(db);
    assert.equal(await store.lastDoneHash('app-1', 'tbl_h', 'derive'), null);
    const first = await store.start('app-1', 'tbl_h', 'derive', 1, 'hash-a');
    assert.equal(await store.lastDoneHash('app-1', 'tbl_h', 'derive'), null, 'still running');
    await store.finish(first, 'done', { done: 1, changed: 0, errors: 0 });
    assert.equal(await store.lastDoneHash('app-1', 'tbl_h', 'derive'), 'hash-a');
    const second = await store.start('app-1', 'tbl_h', 'derive', 1, 'hash-b');
    await store.finish(second, 'failed', { done: 0, changed: 0, errors: 0 }, 'stopped');
    assert.equal(await store.lastDoneHash('app-1', 'tbl_h', 'derive'), 'hash-a', 'a failed run leaves the last good hash');
});

test('stale marks: one per table, the first reason kept, cleared only by a job that started after them', async () => {
    await pg.exec('DELETE FROM studio_app_derive_stale');
    const store = makeTableJobStore(db);
    assert.equal(await store.staleOf('app-1', 'tbl_s'), null);
    const early = await store.start('app-1', 'tbl_s', 'derive', 1);
    await store.finish(early, 'done', { done: 1, changed: 0, errors: 0 });
    await store.markStale('app-1', 'tbl_s', 'sync');
    await store.markStale('app-1', 'tbl_s', 'other');
    await store.markStale('app-2', 'tbl_s', 'sync');
    const mark = await store.staleOf('app-1', 'tbl_s');
    assert.deepEqual([mark.appId, mark.tableId, mark.reason], ['app-1', 'tbl_s', 'sync']);
    assert.equal((await store.listStale(10)).length, 2);
    assert.equal((await store.listStale(1)).length, 1);

    await store.clearStale('app-1', 'tbl_s', early);
    assert.ok(await store.staleOf('app-1', 'tbl_s'), 'a job that started before the mark does not clear it');
    const late = await store.start('app-1', 'tbl_s', 'derive', 1);
    await store.clearStale('app-1', 'tbl_s', late);
    assert.equal(await store.staleOf('app-1', 'tbl_s'), null);
    await store.clearStale('app-2', 'tbl_s', null);
    assert.deepEqual(await store.listStale(10), []);
});

test('a mark made while a job runs outlives that job\'s clear; a mark made before it does not', async () => {
    await pg.exec('DELETE FROM studio_app_derive_stale');
    const store = makeTableJobStore(db);
    await store.markStale('app-1', 'tbl_r', 'sync');
    const job = await store.start('app-1', 'tbl_r', 'derive', 10);
    await store.markStale('app-1', 'tbl_r', 'sync');            // a write the job may already have paged past
    await store.finish(job, 'done', { done: 10, changed: 0, errors: 0 });
    await store.clearStale('app-1', 'tbl_r', job);
    assert.ok(await store.staleOf('app-1', 'tbl_r'), 'the mark made during the job stays for the next pass');
    const next = await store.start('app-1', 'tbl_r', 'derive', 10);
    await store.finish(next, 'done', { done: 10, changed: 0, errors: 0 });
    await store.clearStale('app-1', 'tbl_r', next);
    assert.equal(await store.staleOf('app-1', 'tbl_r'), null, 'a job that started after the last mark clears it');
});

test('a mark that waits is left out of the list until its time, so newer marks get their turn', async () => {
    await pg.exec('DELETE FROM studio_app_derive_stale');
    const store = makeTableJobStore(db);
    await store.markStale('app-1', 'tbl_w1', 'sync');
    await store.markStale('app-1', 'tbl_w2', 'sync');
    await store.deferStale('app-1', 'tbl_w1', 60_000);
    assert.deepEqual((await store.listStale(1)).map((m) => m.tableId), ['tbl_w2'], 'the waiting mark does not hold the newer one back');
    await store.markStale('app-1', 'tbl_w1', 'sync');
    assert.deepEqual((await store.listStale(10)).map((m) => m.tableId), ['tbl_w2'], 'a new write does not cut the wait short');
    await store.deferStale('app-1', 'tbl_w1', 0);
    assert.deepEqual((await store.listStale(10)).map((m) => m.tableId), ['tbl_w1', 'tbl_w2'], 'its time come, it is listed again, oldest first');
});

test('recentJobs: the newest jobs per table of one app, a silent running job read as interrupted; staleMarksOf: the app\'s marks', async () => {
    await pg.exec('DELETE FROM studio_app_derive_stale');
    const store = makeTableJobStore(db);
    for (let i = 0; i < 4; i += 1) {
        const id = await store.start('app-1', 'tbl_a', 'derive', 10 + i);
        await store.finish(id, i === 3 ? 'failed' : 'done', { done: 10, changed: i, errors: 0 }, i === 3 ? 'A rule could not run.' : null);
    }
    const silent = await store.start('app-1', 'tbl_b', 'derive', 5);
    await pg.query("UPDATE studio_app_table_jobs SET heartbeat_at = NOW() - interval '1 hour' WHERE id = $1", [silent]);
    await store.start('app-2', 'tbl_a', 'derive', 99);
    await store.markStale('app-1', 'tbl_b', 'no_sandbox');
    await store.markStale('app-2', 'tbl_a', 'no_sandbox');

    const jobs = await store.recentJobs('app-1', { perTable: 2 });
    assert.deepEqual(jobs.map((j) => [j.tableId, j.rows, j.status]), [['tbl_a', 13, 'failed'], ['tbl_a', 12, 'done'], ['tbl_b', 5, 'interrupted']]);
    assert.equal(jobs[0].error, 'A rule could not run.');
    assert.equal(jobs[0].kind, 'derive');
    assert.deepEqual((await store.recentJobs('app-1', { tableId: 'tbl_b' })).map((j) => j.tableId), ['tbl_b']);
    assert.deepEqual((await store.recentJobs('app-1', { kind: 'other' })), []);
    assert.deepEqual((await store.staleMarksOf('app-1')).map((m) => [m.appId, m.tableId, m.reason]), [['app-1', 'tbl_b', 'no_sandbox']]);
});
