// @typecheck strict
/**
 * The two halves of a "scan what is due, work it off" job, shared by
 * jobs/datatableNcSync.js and jobs/studioAppConnectorSync.js.
 *
 *   runWorkerPool(items, 3, async (item) => ...)
 *     A pool of at most `concurrency` workers pulling from one shared cursor:
 *     bounded parallelism without letting a fast item wait on a slow one.
 *
 *   const tick = createLockedTick({ pool, lockKey, job, label, run });
 *     One pass of a periodic job under a session advisory lock on a NUMBERED
 *     key (`pg_try_advisory_lock($1)`), so only one replica scans per tick,
 *     plus an in-process in-flight guard so a slow upstream cannot stack
 *     ticks. `run()` resolving `false` (or throwing) marks the pass as an
 *     error in the `recordJobRun` series; a pass another replica owns records
 *     nothing. With `work`, only the claiming runs under the lock and the
 *     work itself after it (see createLockedTick). Jobs locked by NAME use
 *     ./namedLock.js instead.
 */

'use strict';

const metrics = require('../../telemetry/metrics');
const log = require('../../telemetry/log');
const { bestEffort } = require('../../utils/bestEffort');

/**
 * @template T
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T) => Promise<void>} worker
 * @returns {Promise<void>}
 */
async function runWorkerPool(items, concurrency, worker) {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        for (;;) {
            const i = cursor++;
            if (i >= items.length) return;
            await worker(items[i]);
        }
    });
    await Promise.all(workers);
}

/**
 * `work` (optional): the second half of a pass, run AFTER the lock is released and the connection
 * returned. `run` then only claims under the lock (quick) and answers what it claimed; `work` gets
 * that and does the slow part, so a pass that waits on slow upstreams holds no pool connection.
 * The in-flight guard spans both halves; the pass is an error when either half says so.
 * @param {{
 *   pool: { connect: () => Promise<{ query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>, release: () => void }> },
 *   lockKey: number,
 *   job: string,
 *   label: string,
 *   run: () => Promise<any>,
 *   work?: (claimed: any) => Promise<boolean|void>,
 * }} opts
 * @returns {() => Promise<void>}
 */
function createLockedTick({ pool, lockKey, job, label, run, work }) {
    let inFlight = false;
    /** The first half under the lock: whether this replica owns the pass, what run answered, and whether it went well. */
    async function locked() {
        /** @type {Awaited<ReturnType<typeof pool.connect>> | null} */
        let client = null;
        let acquired = false;
        try {
            client = await pool.connect();
            const lockRes = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [lockKey]);
            acquired = !!lockRes.rows[0]?.locked;
            if (!acquired) return { acquired, ok: true, value: undefined }; // another replica owns this tick
            const value = await run();
            return { acquired, ok: work ? true : value !== false, value };
        } catch (e) {
            log.warn(`[${label}] tick error:`, /** @type {Error} */ (e).message);
            return { acquired, ok: false, value: undefined, failed: true };
        } finally {
            if (client) {
                try { if (acquired) await client.query('SELECT pg_advisory_unlock($1)', [lockKey]); } catch (err) { bestEffort('jobs/lib/workerPool:createLockedTick', err); /* best-effort */ }
                client.release();
            }
        }
    }
    return async function lockedTick() {
        if (inFlight) return;
        inFlight = true;
        const t0 = Date.now();
        try {
            const first = await locked();
            let ok = first.ok;
            if (first.acquired && work && !first.failed) {
                try {
                    if ((await work(first.value)) === false) ok = false;
                } catch (e) {
                    ok = false;
                    log.warn(`[${label}] tick error:`, /** @type {Error} */ (e).message);
                }
            }
            if (first.acquired) metrics.recordJobRun({ job, status: ok ? 'ok' : 'error', durationMs: Date.now() - t0 });
        } finally {
            inFlight = false;
        }
    };
}

module.exports = { runWorkerPool, createLockedTick };
