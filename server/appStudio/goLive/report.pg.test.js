'use strict';

/**
 * The full round (goLive/report.mts) against the REAL job store on Postgres (PGlite, in-process):
 * a round longer than the store's stale time keeps its job by beating, so a second check does not
 * start next to it; a round whose job was taken from it drops its verdict. The stale time and the
 * beat are shortened to a second and a fifth of one.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/report.pg.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeTableJobStore, TABLE_JOBS_DDL } = require('../../stores/studioAppData/tableJobs.mts');
const { startFullRound, runningRound } = require('./report.mts');

const { pg, db } = pgliteDb();
const jobs = makeTableJobStore(db, { staleSeconds: 1 });
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

test.before(async () => {
    await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY)');
    await pg.exec("INSERT INTO studio_apps (id) VALUES ('app_a'), ('app_b')");
    for (const sql of TABLE_JOBS_DDL) await pg.exec(sql);
});
test.after(async () => { await pg.close(); });

/** A round of one test that takes `ms`. */
function deps(ms, heartbeatMs) {
    return {
        jobs: () => jobs, log: { warn() {} }, heartbeatMs,
        runTests: async () => { await pause(ms); return { verdict: 'passed', tests: [{ id: 't1', name: 'one', status: 'passed' }] }; },
    };
}
const request = (appId, results) => ({ appId, ownerId: 'owner', fingerprint: 'fp', testCount: 1, revisions: new Map(), affected: new Set(), onResult: async (r) => { results.push(r.verdict); } });

test('a round longer than the stale time keeps its lock; no second check starts next to it', async () => {
    const results = [];
    const first = await startFullRound(request('app_a', results), deps(1600, 200));
    assert.equal(first.started, true);
    await pause(1300);
    assert.equal((await runningRound('app_a', deps(0, 200))).running, true);
    const second = await startFullRound(request('app_a', results), deps(0, 200));
    assert.equal(second.started, false);
    await first.done;
    assert.deepEqual(results, ['passed']);
    assert.equal((await jobs.latest('app_a', '_app', 'golive')).status, 'done');
});

test('a round whose job was taken from it gives no verdict and no continuation', async () => {
    const results = [];
    const silent = await startFullRound(request('app_b', results), deps(1600, 60_000));
    await pause(1300);
    // Silent past the stale time: the next start marks it interrupted and takes the lock.
    const next = await startFullRound(request('app_b', []), deps(0, 60_000));
    assert.equal(next.started, true);
    await Promise.all([silent.done, next.done]);
    assert.deepEqual(results, [], 'the interrupted round reports nothing');
});
