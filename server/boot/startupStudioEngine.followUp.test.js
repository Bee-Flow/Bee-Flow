/**
 * The later looks after the boot pass of boot/startupStudioEngine.mts: an app that appears on
 * SQLite after the pass listed its apps (created on an old-version pod during a rolling upgrade)
 * is moved without a restart.
 *
 * Every seam is filled in: the lock pool, the list of apps, the move of one app, the log and the
 * sleep between looks. No database and no timer.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test boot/startupStudioEngine.followUp.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { startStudioEngineMigration, LOCK_NAME } = require('./startupStudioEngine.mts');
const state = require('../utils/studioEngineMigrationState.mts');

/** @typedef {import('../core/dataEngine/studioPgMigration.mts').AppRow} App */

/** @param {string} id @returns {App} */
const app = (id) => ({ id, user_id: 'owner-1', name: `App ${id}` });

/** @param {{ held?: boolean }} [o] */
function lockPool({ held = false } = {}) {
    const seen = { tries: 0, /** @type {string[]} */ names: [] };
    return {
        seen,
        connect: async () => ({
            /** @param {string} sql @param {string[]} [params] */
            query: async (sql, params) => {
                if (sql.includes('pg_try_advisory_lock')) {
                    seen.tries++;
                    seen.names.push(String(params && params[0]));
                    return { rows: [{ locked: !held }] };
                }
                return { rows: [] };
            },
            release: () => {},
        }),
    };
}

/**
 * The boot pass finds nothing; an app appears on SQLite before the `appearsAt`-th later look.
 * @param {{ appearsAt?: number, held?: boolean, passes?: number }} [o]
 */
function harness({ appearsAt = 2, held = false, passes = 3 } = {}) {
    /** @type {App[]} */
    let pending = [];
    let looks = 0;
    const calls = {
        /** @type {Array<{ onlyNew: boolean }>} */ lists: [],
        /** @type {string[]} */ moved: [],
        /** @type {number[]} */ sleeps: [],
        /** @type {Array<PromiseLike<unknown>>} */ tracked: [],
    };
    /** @type {() => void} */
    let finished = () => {};
    const allLooksDone = new Promise((resolve) => { finished = () => resolve(undefined); });
    const pool = lockPool({ held });
    const lines = /** @type {Array<{ level: string, msg: string }>} */ ([]);
    const deps = {
        dialect: 'pg',
        pool,
        ready: async () => {},
        listApps: async (/** @type {{ onlyNew: boolean }} */ opts) => { calls.lists.push(opts); return pending; },
        migrateApp: async (/** @type {App} */ a) => {
            calls.moved.push(a.id);
            pending = pending.filter((p) => p.id !== a.id);
            return {
                id: a.id, name: a.name, status: 'migrated', tables: {}, junctions: {}, degradedComputed: [],
                coercionFallbacks: [], coercionCount: 0, danglingRelations: [], notes: [],
            };
        },
        recordFailure: async () => {},
        dbStore: { invalidate: async () => {} },
        followUpPasses: passes,
        followUpDelayMs: 11,
        followUpSleep: async (/** @type {number} */ ms) => {
            calls.sleeps.push(ms);
            looks += 1;
            if (looks === appearsAt) pending = [app('late')];
        },
        onFollowUpsDone: () => finished(),
        track: (/** @type {string} */ _name, /** @type {PromiseLike<unknown>} */ work) => { calls.tracked.push(work); },
        log: {
            info: (/** @type {string} */ msg) => { lines.push({ level: 'info', msg }); },
            warn: (/** @type {string} */ msg) => { lines.push({ level: 'warn', msg }); },
            error: (/** @type {string} */ msg) => { lines.push({ level: 'error', msg }); },
        },
    };
    return { deps, calls, pool, lines, allLooksDone };
}

test.afterEach(() => state._resetForTests());

test('an app that appears on SQLite after the boot pass is moved by a later look, without a restart', async () => {
    const h = harness({ appearsAt: 2, passes: 3 });
    startStudioEngineMigration(h.deps);
    await h.calls.tracked[0];
    await h.allLooksDone;
    assert.deepEqual(h.calls.moved, ['late']);
    assert.deepEqual(h.calls.sleeps, [11, 11, 11], 'as many looks as configured, each after a wait');
    assert.ok(h.calls.lists.slice(1).every((o) => o.onlyNew === true), 'a later look leaves out the apps a pass failed on');
    assert.deepEqual(h.pool.seen.names, [LOCK_NAME], 'the lock is taken only by the look that found an app');
    assert.equal(state.isStudioEngineMigrating(), false, 'a later look does not turn requests into "being moved"');
});

test('a later look whose lock another replica holds moves nothing and says nothing', async () => {
    const h = harness({ appearsAt: 1, passes: 2, held: true });
    startStudioEngineMigration(h.deps);
    await h.calls.tracked[0];
    await h.allLooksDone;
    assert.deepEqual(h.calls.moved, []);
    assert.equal(h.pool.seen.tries, 2, 'it asks again at the next look');
    assert.deepEqual(h.lines, []);
});

test('a later look that fails is a warning, and the next look still runs', async () => {
    const h = harness({ appearsAt: 1, passes: 2 });
    let first = true;
    const realList = h.deps.listApps;
    h.deps.listApps = async (opts) => {
        if (h.calls.sleeps.length === 1 && first) { first = false; throw new Error('connection reset'); }
        return realList(opts);
    };
    startStudioEngineMigration(h.deps);
    await h.calls.tracked[0];
    await h.allLooksDone;
    assert.deepEqual(h.calls.moved, ['late']);
    assert.ok(h.lines.some((l) => l.level === 'warn' && l.msg.includes('connection reset')));
});
