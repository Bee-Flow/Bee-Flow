'use strict';

/**
 * The data job queue and its run log (dataJobQueue.mts) against a real Postgres (PGlite): a job
 * is queued once, claimed once, written only by the claim that holds it, taken over when it goes
 * silent, and every run (a failed one too) stays in the log with its counts and error code.
 *
 * Run: cd server && node --test stores/studioAppData/dataJobQueue.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { TABLE_JOBS_DDL } = require('./tableJobs.mts');
const { makeDataJobQueue } = require('./dataJobQueue.mts');
const { makeTableJobStore } = require('./tableJobs.mts');

const { pg, close } = usePglitePool();
const db = { query: (sql, params) => pg.query(sql, params) };
const queue = makeDataJobQueue(db);

before(async () => {
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2')");
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
});
after(close);
beforeEach(() => pg.exec('DELETE FROM studio_app_table_jobs'));

const load = (over = {}) => ({ appId: 'app-1', orgId: 'org-1', tableId: 'tbl_raw', kind: 'load', lane: 'write', sourceId: 'src_a', ...over });

test('a second ask for the same app, table, kind and lane answers the queued job', async () => {
    const a = await queue.enqueue(load());
    const b = await queue.enqueue(load());
    assert.deepEqual([a.existing, b.existing, b.jobId], [false, true, a.jobId]);
    assert.equal((await queue.enqueue(load({ tableId: 'tbl_other' }))).existing, false);
    assert.equal((await queue.enqueue(load({ lane: 'preview' }))).existing, false);
});

test('one running write job per table: a second job for it cannot be claimed while the first runs', async () => {
    const first = await queue.enqueue(load());
    const second = await queue.enqueue(load({ kind: 'refresh' }));
    assert.ok(await queue.claim(first.jobId, 'tok-1'));
    assert.deepEqual((await queue.due(['write'], 10)).map((j) => j.jobId), [], 'the busy table is not due');
    assert.equal(await queue.claim(second.jobId, 'tok-2'), null, 'the unique index refuses a second running job');
    await queue.finish(first.jobId, 'tok-1', { status: 'done', rowsIn: 3, inserted: 3 });
    assert.ok(await queue.claim(second.jobId, 'tok-2'));
});

test('one go-live check per app, whatever its table, beside the app\'s running write jobs', async () => {
    const write = await queue.enqueue(load());
    const g1 = await queue.enqueue(load({ kind: 'golive', lane: 'golive', tableId: '_app', sourceId: null }));
    const g2 = await queue.enqueue(load({ kind: 'golive_seed', lane: 'golive', tableId: 'tbl_x', sourceId: null }));
    assert.ok(await queue.claim(write.jobId, 'w'));
    assert.ok(await queue.claim(g1.jobId, 'g1'), 'a go-live check runs beside a load');
    assert.equal(await queue.claim(g2.jobId, 'g2'), null, 'a second go-live check of the app waits');
    assert.deepEqual((await queue.due(['golive'], 10)).map((j) => j.jobId), []);
    const counts = await queue.runningCounts();
    assert.deepEqual(counts.byApp.get('app-1'), { write: 1, preview: 0, golive: 0 }, 'the go-live lane counts in no cap');
    assert.equal(counts.byOrg.get('org-1'), 1);
});

test('only the claim that holds a job writes it: a job taken over cannot be finished by its old runner', async () => {
    const { jobId } = await queue.enqueue(load());
    const claimed = await queue.claim(jobId, 'old');
    assert.equal(claimed.attempt, 1);
    assert.equal(await queue.beat(jobId, 'old', { rowsIn: 10, inserted: 10 }), true);
    await pg.query("UPDATE studio_app_table_jobs SET heartbeat_at = NOW() - interval '1 hour' WHERE id = $1", [jobId]);
    assert.equal(await queue.takeOverStale(60), 1);
    const again = await queue.claim(jobId, 'new');
    assert.deepEqual([again.attempt, again.counts.rowsIn, again.counts.inserted], [2, 10, 10], 'the second claim goes on with the counts so far');
    assert.equal(await queue.beat(jobId, 'old'), false);
    assert.equal(await queue.finish(jobId, 'old', { status: 'done' }), false);
    assert.equal(await queue.finish(jobId, 'new', { status: 'done', rowsIn: 20, inserted: 20 }), true);
});

test('a job past its time or its attempts fails with a code and the env value in its sentence', async () => {
    const slow = await queue.enqueue(load());
    await queue.claim(slow.jobId, 't');
    await pg.query("UPDATE studio_app_table_jobs SET started_at = NOW() - interval '2 hours' WHERE id = $1", [slow.jobId]);
    const tried = await queue.enqueue(load({ tableId: 'tbl_b' }));
    await pg.query('UPDATE studio_app_table_jobs SET attempt = 5 WHERE id = $1', [tried.jobId]);
    assert.equal(await queue.failOverdue(60 * 60 * 1000, 5), 2);
    const runs = await queue.listRuns('app-1');
    const byId = new Map(runs.map((r) => [r.jobId, r]));
    assert.equal(byId.get(slow.jobId).errorCode, 'max_run_time');
    assert.match(byId.get(slow.jobId).error, /STUDIO_WH_MAX_RUN_MS/);
    assert.equal(byId.get(tried.jobId).errorCode, 'too_many_attempts');
    assert.match(byId.get(tried.jobId).error, /STUDIO_WH_MAX_ATTEMPTS/);
});

test('every run is in the log, a failed one too, with status, rows, duration and error code', async () => {
    const ok = await queue.enqueue(load());
    await queue.claim(ok.jobId, 'a');
    await queue.finish(ok.jobId, 'a', { status: 'done', rowsIn: 5, inserted: 4, updated: 1 });
    const bad = await queue.enqueue(load());
    await queue.claim(bad.jobId, 'b');
    await queue.finish(bad.jobId, 'b', { status: 'failed', rowsIn: 2, rejected: 2, errorCode: 'key_missing', error: 'The rows have no key.' });
    const runs = await queue.listRuns('app-1', { sourceId: 'src_a' });
    assert.deepEqual(runs.map((r) => [r.jobId, r.status, r.rowsIn, r.errorCode]), [[bad.jobId, 'failed', 2, 'key_missing'], [ok.jobId, 'done', 5, null]]);
    assert.ok(runs.every((r) => typeof r.durationMs === 'number' && r.durationMs >= 0));
    assert.deepEqual(await queue.getRun('app-1', bad.jobId).then((r) => r.error), 'The rows have no key.');
    assert.equal(await queue.getRun('app-2', bad.jobId), null, 'a run is read within its app');
});

test('a deferred job waits with its reason; a cancelled one leaves the queue; old runs are pruned', async () => {
    const { jobId } = await queue.enqueue(load());
    await queue.defer(jobId, 60_000, 'awaiting_confirmation');
    assert.deepEqual(await queue.due(['write'], 10), []);
    assert.deepEqual([...await queue.liveJobIds('app-1')], [jobId], 'a waiting job is live (a load keeps its seen keys)');
    assert.equal((await queue.listRuns('app-1'))[0].errorCode, 'awaiting_confirmation');
    assert.equal(await queue.cancelQueued('app-1', 'src_a'), 1);
    assert.equal((await queue.listRuns('app-1'))[0].status, 'cancelled');
    assert.equal((await queue.liveJobIds('app-1')).size, 0, 'a cancelled one is not');
    await pg.query("UPDATE studio_app_table_jobs SET ended_at = NOW() - interval '100 days'");
    assert.equal(await queue.prune(0), 0, '0 keeps the log');
    assert.equal(await queue.prune(90), 1);
});

test('the derive jobs of the same table go on as before beside the queue', async () => {
    const derive = makeTableJobStore(db);
    const id = await derive.start('app-1', 'tbl_raw', 'derive', 10);
    assert.ok(id);
    assert.equal((await derive.latest('app-1', 'tbl_raw', 'derive')).status, 'running');
    assert.deepEqual(await queue.listRuns('app-1'), [], 'a derive job is no data run');
});

test('a refresh run keeps which way it ran and why; the lowest open load below a refresh is found', async () => {
    const run = await queue.enqueue(load({ kind: 'refresh', tableId: 'tbl_model', sourceId: null }));
    assert.ok(await queue.claim(run.jobId, 'r'));
    const mode = { mode: 'parts', reason: 'changed', n: 1204, text: 'In parts: 1,204 changed rows.' };
    await queue.finish(run.jobId, 'r', { status: 'done', rowsIn: 1204, inserted: 1300, deleted: 1290, refreshMode: mode });
    const [listed] = await queue.listRuns('app-1', { kind: 'refresh' });
    assert.deepEqual(listed.refreshMode, mode);
    assert.equal((await queue.getRun('app-1', run.jobId)).refreshMode.text, 'In parts: 1,204 changed rows.');

    const open = await queue.enqueue(load({ tableId: 'tbl_raw' }));
    const later = await queue.enqueue(load({ kind: 'refresh', tableId: 'tbl_model2', sourceId: null }));
    assert.equal(await queue.openBelow('app-1', ['tbl_raw'], later.jobId), Number(open.jobId));
    assert.equal(await queue.openBelow('app-1', ['tbl_raw'], open.jobId), null, 'a load queued after the refresh is not below it');
    assert.equal(await queue.openBelow('app-1', ['tbl_other'], later.jobId), null);
    assert.equal(await queue.openBelow('app-2', ['tbl_raw'], later.jobId), null, 'another app\'s loads do not count');
});
