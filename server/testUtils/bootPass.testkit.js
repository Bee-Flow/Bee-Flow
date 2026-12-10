// @typecheck
'use strict';

/**
 * The two seams every start-up pass under a named advisory lock has, for its test: the pool the
 * lock is taken on, and the log.
 *
 *   const pool = lockPool({ held: 2 });   // found taken twice, then free
 *   const log = recordingLog();
 *   await pass({ pool, log, ... });
 *   pool.seen     // { tries, unlocks, released, names }
 *   log.lines     // [{ level, msg }]
 */

/**
 * A pool whose only connection answers the advisory lock as told: `held` is how many times the
 * lock is found taken before it is free (Infinity: another replica keeps it).
 * @param {{ held?: number }} [o]
 */
function lockPool({ held = 0 } = {}) {
    const seen = { tries: 0, unlocks: 0, released: 0, /** @type {string[]} */ names: [] };
    return {
        seen,
        connect: async () => ({
            /** @param {string} sql @param {any[]} [params] */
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
}

/** A log that keeps its lines. */
function recordingLog() {
    /** @type {Array<{ level: string, msg: string }>} */
    const lines = [];
    return {
        lines,
        info: (/** @type {string} */ msg) => { lines.push({ level: 'info', msg }); },
        warn: (/** @type {string} */ msg) => { lines.push({ level: 'warn', msg }); },
        error: (/** @type {string} */ msg) => { lines.push({ level: 'error', msg }); },
    };
}

module.exports = { lockPool, recordingLog };
