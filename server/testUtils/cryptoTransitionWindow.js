// @typecheck strict
/**
 * The crypto transition window (security/cryptoTransition.mts) for a store
 * test: started in memory, open or already closed, with its counters readable
 * and no config store, notices or organisations behind it.
 *
 *   const win = require('../testUtils/cryptoTransitionWindow');
 *   await win.open();                     // or win.closed()
 *   ... the code under test ...
 *   assert.equal(await win.count('legacy_envelope_read'), 1);
 *   after(win.reset);
 */

'use strict';

const DAY_MS = 86_400_000;

const transition = () => require('../security/cryptoTransition.mts');

/** @param {string} startedAtIso */
async function startAt(startedAtIso) {
    const t = transition();
    t.__resetForTests({
        config: { getConfigFresh: async () => null, mutateConfig: async () => startedAtIso },
        orgs: { getAllOrganizations: async () => [] },
        log: { warn() {}, info() {} },
    });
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

module.exports = { open, closed, count, reset };
