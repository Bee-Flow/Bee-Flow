// @typecheck strict
/**
 * The crypto transition window (security/cryptoTransition.mts) for tests, on in-memory stores:
 * no config store, notices or organisations behind it. One helper for every kind of test.
 *
 *   const win = require('../testUtils/cryptoTransitionWindow');
 *
 * A store test (a window that is open or already closed, counters readable):
 *   await win.open();                     // or win.closed()
 *   assert.equal(await win.count('legacy_envelope_read'), 1);
 *   after(win.reset);
 *
 * A test of a signature check (started on T0 with a clock the test moves, notices recorded):
 *   const w = await win.startWindow();    // the clock one day in
 *   w.afterTheWindow();                   // 61 days in: older forms are refused
 *   w.insideTheWindow();
 *   (await w.counted()).total             // what was counted as missing_pqs
 *   w.sent                                // the notices to administrators
 *   await w.stop();                       // in after()
 *
 * A test of sealed routes, whose clock is the seal's (auth/pqSeal/sealedRoutes.testkit.js):
 *   const w = await win.memoryWindow();   // starts on the clock's time
 *   await w.start(); ... await w.close();
 */

'use strict';

const DAY_MS = 86_400_000;
const T0 = Date.parse('2026-12-08T10:00:00.000Z');

const transition = () => require('../security/cryptoTransition.mts');

/**
 * The stores the window runs on, in memory. `config` is the whole stored state (the start of the
 * window under `STARTED_AT_KEY`); a test reads it and sets it through the window's own calls.
 * @param {Map<string, unknown>} config
 */
function memoryDeps(config) {
    /** @type {Set<string>} */
    const claimed = new Set();
    /** @type {Array<{ orgId: string, title: string, message: string, category: string }>} */
    const sent = [];
    /** A copy of what is stored, so neither side holds the other's object. @param {string} key */
    const stored = (key) => structuredClone(config.get(key) ?? null);
    const deps = {
        config: {
            getConfigFresh: async (/** @type {string} */ key) => stored(key),
            mutateConfig: async (/** @type {string} */ key, /** @type {(value: unknown) => unknown} */ mutator) => {
                config.set(key, JSON.parse(JSON.stringify(mutator(stored(key)))));
                return stored(key);
            },
        },
        claims: {
            markNotified: async (/** @type {string} */ orgId, /** @type {string} */ kind, /** @type {string} */ id, /** @type {unknown} */ offset) => {
                const k = [orgId, kind, id, offset].join('#');
                if (claimed.has(k)) return false;
                claimed.add(k);
                return true;
            },
        },
        notices: {
            notify: async (/** @type {string} */ orgId, /** @type {{ title: string, message: string, category: string }} */ notice) => {
                sent.push({ orgId, ...notice });
                return 1;
            },
        },
        orgs: { getAllOrganizations: async () => [] },
        log: { warn() {}, info() {} },
    };
    return { deps, sent };
}

/** @param {string} startedAtIso */
async function startAt(startedAtIso) {
    const t = transition();
    const config = new Map([[t.STARTED_AT_KEY, startedAtIso]]);
    t.__resetForTests(memoryDeps(config).deps);
    await t.start();
}

/** A window that started now: older forms are still accepted. */
const open = () => startAt(new Date().toISOString());

/** A window that ended long ago: older forms are refused. */
const closed = () => startAt(new Date(Date.now() - 10_000 * DAY_MS).toISOString());

/**
 * How many uses of an older form of `kind` were counted since the last reset.
 * @param {string} kind
 */
async function count(kind) {
    const snapshot = /** @type {Record<string, { total: number }>} */ (await transition().counters());
    return snapshot[kind]?.total ?? 0;
}

/** Stop the timers and forget everything (after a test). */
function reset() {
    transition().__resetForTests(null);
}

/**
 * A window started on T0, with a clock the test moves (one day in to begin with).
 * Stop it with `stop()`.
 */
async function startWindow() {
    delete process.env.CRYPTO_FALLBACK_DAYS;
    const t = transition();
    const { deps, sent } = memoryDeps(new Map([[t.STARTED_AT_KEY, new Date(T0).toISOString()]]));
    let now = T0 + DAY_MS;
    t.__resetForTests(deps);
    t.__setClockForTests(() => now);
    await t.start();
    return {
        sent,
        insideTheWindow() { now = T0 + DAY_MS; },
        afterTheWindow() { now = T0 + 61 * DAY_MS; },
        /** What was counted as `missing_pqs` so far. */
        counted: async () => /** @type {{ total: number, byDetail: Record<string, number> }} */ ((await t.counters()).missing_pqs),
        async stop() {
            await t.stop();
            t.__resetForTests(null);
        },
    };
}

/**
 * The window over a config store in memory with nothing stored yet, so `start()` starts it at the
 * time the clock reads (the seal's clock, see sealedRoutes.testkit.js). For a test without a
 * database; a test with one calls `transition.start()` on the real store.
 */
async function memoryWindow() {
    const t = transition();
    t.__resetForTests(memoryDeps(new Map()).deps);
    return {
        start: () => t.start(),
        async close() {
            await t.stop();
            t.__resetForTests(null);
        },
    };
}

module.exports = { DAY_MS, T0, open, closed, count, reset, startWindow, memoryWindow };
