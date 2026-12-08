/**
 * The boot phase that moves App Studio apps from SQLite to Postgres at start
 * (boot/startupStudioEngine.mts), and the start of the App Studio jobs that waits for it
 * (boot/startupJobs.js startStudioAppJobs).
 *
 * Everything the phase touches is a seam: the lock pool, the list of apps, the move of one app,
 * the engine facade, the log and the boot-step tracker. No database, no timer, no storage.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test boot/startupStudioEngine.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { startStudioEngineMigration, moveAppsToPostgres, LOCK_NAME, BOOT_STEP } = require('./startupStudioEngine.mts');
const state = require('../utils/studioEngineMigrationState.mts');
const { startStudioAppJobs } = require('./startupJobs');

/** @typedef {import('../core/dataEngine/studioPgMigration.mts').AppRow} App */

/**
 * A pool whose only connection answers the advisory lock as told: `held` is how many times the
 * lock is found taken before it is free.
 * @param {{ held?: number }} [o]
 */
function lockPool({ held = 0 } = {}) {
    const seen = { tries: 0, unlocks: 0, released: 0, /** @type {string[]} */ names: [] };
    const pool = {
        seen,
        connect: async () => ({
            /** @param {string} sql @param {string[]} [params] */
            query: async (sql, params) => {
                if (sql.includes('pg_try_advisory_lock')) {
                    seen.tries++;
                    seen.names.push(String(params && params[0]));
                    return { rows: [{ locked: seen.tries > held }] };
                }
                if (sql.includes('pg_advisory_unlock')) seen.unlocks++;
                return { rows: [] };
            },
            release: () => { seen.released++; },
        }),
    };
    return pool;
}

function fakeLog() {
    /** @type {Array<{ level: string, msg: string }>} */
    const lines = [];
    return {
        lines,
        info: (/** @type {string} */ msg) => { lines.push({ level: 'info', msg }); },
        warn: (/** @type {string} */ msg) => { lines.push({ level: 'warn', msg }); },
        error: (/** @type {string} */ msg) => { lines.push({ level: 'error', msg }); },
    };
}

/** @param {string} id @returns {App} */
const app = (id) => ({ id, user_id: 'owner-1', name: `App ${id}` });

/** @param {string} id @returns {import('../core/dataEngine/studioPgMigration.mts').MigrationResult} */
const moved = (id) => ({
    id, name: `App ${id}`, status: 'migrated', tables: {}, junctions: {}, degradedComputed: [],
    coercionFallbacks: [], coercionCount: 0, danglingRelations: [], notes: [],
});

/**
 * The seams of one start, with what happened recorded in `calls`.
 * @param {{ apps?: App[], failing?: string[], held?: number, lockAttempts?: number, onMove?: (id: string) => void }} [o]
 */
function harness({ apps = [], failing = [], held = 0, lockAttempts = 1, onMove } = {}) {
    const calls = {
        /** @type {string[]} */ events: [],
        /** @type {Array<{ onlyNew: boolean }>} */ lists: [],
        /** @type {Array<{ id: string, message: string }>} */ failures: [],
        /** @type {number[]} */ sleeps: [],
        /** @type {Array<{ name: string, work: PromiseLike<unknown> }>} */ tracked: [],
    };
    const pool = lockPool({ held });
    const log = fakeLog();
    /** @type {Required<import('./startupStudioEngine.mts').StudioEngineDeps>} */
    const deps = {
        dialect: 'pg',
        pool,
        ready: async () => {},
        listApps: async (/** @type {{ onlyNew: boolean }} */ opts) => { calls.lists.push(opts); return apps; },
        migrateApp: async (/** @type {App} */ a) => {
            if (onMove) onMove(a.id);
            if (failing.includes(a.id)) { calls.events.push(`rollback:${a.id}`); throw new Error(`the file of ${a.id} is not the one the app row names`); }
            calls.events.push(`commit:${a.id}`);
            return moved(a.id);
        },
        recordFailure: async (/** @type {App} */ a, /** @type {string} */ message) => { calls.failures.push({ id: a.id, message }); },
        dbStore: { invalidate: async (/** @type {string} */ id) => { calls.events.push(`invalidate:${id}`); } },
        sleep: async (/** @type {number} */ ms) => { calls.sleeps.push(ms); },
        lockAttempts,
        lockDelayMs: 7,
        track: (/** @type {string} */ name, /** @type {PromiseLike<unknown>} */ work) => { calls.tracked.push({ name, work }); },
        log,
    };
    return { deps, calls, pool, log };
}

test.afterEach(() => state._resetForTests());

test('a server on the SQLite engine moves nothing: no boot step, no lock, nothing pending', () => {
    const h = harness({ apps: [app('a')] });
    startStudioEngineMigration({ ...h.deps, dialect: 'sqlite' });
    assert.equal(h.calls.tracked.length, 0);
    assert.equal(h.calls.lists.length, 0);
    assert.equal(state.isStudioEngineMigrating(), false);
});

test('nothing left to move: no lock is taken and the step ends at once', async () => {
    const h = harness({ apps: [] });
    startStudioEngineMigration(h.deps);
    assert.equal(h.calls.tracked[0].name, BOOT_STEP);
    await h.calls.tracked[0].work;
    assert.equal(h.pool.seen.tries, 0, 'the usual start costs one query, not a lock');
    assert.equal(h.log.lines.length, 0, 'and says nothing');
    assert.equal(state.isStudioEngineMigrating(), false);
});

test('the lock is held by another replica: this one moves nothing', async () => {
    const h = harness({ apps: [app('a'), app('b')], held: 99, lockAttempts: 3 });
    const out = await moveAppsToPostgres(h.deps);
    assert.deepEqual(out, { ran: false, summary: null });
    assert.deepEqual(h.calls.events, [], 'no app was touched');
    assert.equal(h.pool.seen.tries, 3, 'it asked as often as it was allowed to');
    assert.deepEqual(h.pool.seen.names, [LOCK_NAME, LOCK_NAME, LOCK_NAME]);
    assert.deepEqual(h.calls.sleeps, [7, 7], 'and waited in between, not after the last time');
    assert.equal(h.pool.seen.unlocks, 0, 'a lock that was never held is never released');
    assert.equal(h.pool.seen.released, 3, 'every connection went back to the pool');
    assert.ok(h.log.lines.some((l) => l.level === 'info' && l.msg.includes('another replica is moving')));
    assert.ok(h.log.lines.some((l) => l.level === 'warn' && l.msg.includes('still holds the lock')));
});

test('the lock comes free after a wait: only the apps nobody tried are moved', async () => {
    const h = harness({ apps: [app('a')], held: 2, lockAttempts: 5 });
    const out = await moveAppsToPostgres(h.deps);
    assert.equal(out.ran, true);
    assert.deepEqual(h.calls.lists, [{ onlyNew: false }, { onlyNew: true }], 'the first list is the look before the lock; the pass after a wait asks for new ones only');
    assert.deepEqual(h.calls.events, ['commit:a', 'invalidate:a']);
    assert.equal(h.pool.seen.unlocks, 1);
});

test('the lock is free at once: every app that is not on Postgres is tried, failed ones of an earlier start too', async () => {
    const h = harness({ apps: [app('a')] });
    await moveAppsToPostgres(h.deps);
    assert.deepEqual(h.calls.lists, [{ onlyNew: false }, { onlyNew: false }]);
});

test('one app that fails does not stop the others, and only a moved app is dropped from the cache', async () => {
    const h = harness({ apps: [app('a'), app('broken'), app('c')], failing: ['broken'] });
    const out = await moveAppsToPostgres(h.deps);
    assert.deepEqual(h.calls.events, ['commit:a', 'invalidate:a', 'rollback:broken', 'commit:c', 'invalidate:c'],
        'app by app, the cache of an app dropped after its own commit, never for the one that rolled back');
    assert.deepEqual(h.calls.failures, [{ id: 'broken', message: 'the file of broken is not the one the app row names' }],
        'the reason is recorded on the row of the app that failed');
    assert.equal(out.summary && out.summary.migrated, 2);
    assert.deepEqual(out.summary && out.summary.failed.map((f) => f.id), ['broken']);

    const summaries = h.log.lines.filter((l) => l.msg.includes('moved 2 of 3 App Studio apps'));
    assert.equal(summaries.length, 1, 'one summary line');
    assert.equal(summaries[0].level, 'error', 'an error line when an app stayed behind');
    assert.ok(summaries[0].msg.includes('1 FAILED') && summaries[0].msg.includes('broken'));
    assert.equal(h.log.lines.filter((l) => l.level === 'warn' && l.msg.includes('app broken could not be moved')).length, 1);
});

test('a pass without failures ends in one info line', async () => {
    const h = harness({ apps: [app('a'), app('b')] });
    await moveAppsToPostgres(h.deps);
    assert.deepEqual(h.log.lines.map((l) => l.level), ['info']);
    assert.ok(h.log.lines[0].msg.startsWith('[StudioEngine] moved 2 of 2 App Studio apps from SQLite to Postgres in '));
});

test('a cache that cannot be dropped is a line in the log, not a failed app', async () => {
    const h = harness({ apps: [app('a')] });
    h.deps.dbStore = { invalidate: async () => { throw new Error('no connection'); } };
    const out = await moveAppsToPostgres(h.deps);
    assert.deepEqual(out.summary && out.summary.failed, []);
    assert.equal(out.summary && out.summary.migrated, 1);
    assert.deepEqual(h.calls.failures, []);
});

test('the boot step fails with the ids of the apps that stayed behind, and the move still ends', async () => {
    const h = harness({ apps: [app('a'), app('broken')], failing: ['broken'] });
    startStudioEngineMigration(h.deps);
    assert.equal(state.isStudioEngineMigrating(), true, 'pending from the tick the phase ran in');
    await assert.rejects(Promise.resolve(h.calls.tracked[0].work), /1 App Studio apps could not be moved to Postgres: broken/);
    assert.equal(state.isStudioEngineMigrating(), false);
    await state.whenStudioEngineSettled();
});

test('a pass that cannot run at all fails the step with one error line and is over', async () => {
    const h = harness({ apps: [app('a')] });
    h.deps.ready = async () => { throw new Error('the database is not reachable'); };
    startStudioEngineMigration(h.deps);
    await assert.rejects(Promise.resolve(h.calls.tracked[0].work), /the database is not reachable/);
    assert.deepEqual(h.log.lines, [{ level: 'error', msg: '[StudioEngine] the move of App Studio apps to Postgres did not run: the database is not reachable' }]);
    assert.equal(state.isStudioEngineMigrating(), false, 'requests fall back to the plain engine answer');
});

test('while the pass runs the process says so; afterwards it does not', async () => {
    /** @type {boolean[]} */
    const during = [];
    const h = harness({ apps: [app('a'), app('b')], onMove: () => during.push(state.isStudioEngineMigrating()) });
    startStudioEngineMigration(h.deps);
    await h.calls.tracked[0].work;
    assert.deepEqual(during, [true, true]);
    assert.equal(state.isStudioEngineMigrating(), false);
});

/** Five job doubles that record their start. */
function jobDoubles() {
    /** @type {string[]} */
    const started = [];
    return {
        started,
        connectorSync: { start: () => { started.push('connectorSync'); } },
        actionRuns: { start: () => { started.push('actionRuns'); } },
        runWake: { start: (/** @type {{ wake: unknown }} */ o) => { started.push(`runWake:${typeof o.wake}`); } },
        triggers: { start: (/** @type {{ pass: unknown }} */ o) => { started.push(`triggers:${typeof o.pass}`); } },
        deriveStale: { start: (/** @type {{ pass: unknown }} */ o) => { started.push(`deriveStale:${typeof o.pass}`); } },
    };
}

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('the App Studio jobs start only after the move has ended, each once', async () => {
    /** @type {() => void} */
    let finishApp = () => {};
    const gate = new Promise((resolve) => { finishApp = () => resolve(undefined); });
    const h = harness({ apps: [app('a')] });
    const realMove = h.deps.migrateApp;
    h.deps.migrateApp = async (a) => { await gate; return realMove(a); };

    startStudioEngineMigration(h.deps);
    const jobs = jobDoubles();
    const startedJobs = startStudioAppJobs(jobs);
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(jobs.started, [], 'an app is still on its way: no sync, no sweep, no wake, no trigger');

    finishApp();
    await h.calls.tracked[0].work;
    await startedJobs;
    assert.deepEqual(jobs.started, ['connectorSync', 'actionRuns', 'runWake:function', 'triggers:function', 'deriveStale:function']);
});

test('the jobs also start after a move that left an app behind', async () => {
    const h = harness({ apps: [app('broken')], failing: ['broken'] });
    startStudioEngineMigration(h.deps);
    const jobs = jobDoubles();
    const startedJobs = startStudioAppJobs(jobs);
    await assert.rejects(Promise.resolve(h.calls.tracked[0].work));
    await startedJobs;
    assert.equal(jobs.started.length, 5);
});

test('without a move (SQLite engine, or nothing begun) the jobs start in the next turn', async () => {
    const jobs = jobDoubles();
    await startStudioAppJobs(jobs);
    assert.equal(jobs.started.length, 5);
});

test('a job that fails to start does not reject the start of boot', async () => {
    const jobs = jobDoubles();
    jobs.connectorSync = { start: () => { throw new Error('no database'); } };
    await assert.doesNotReject(startStudioAppJobs(jobs));
});
