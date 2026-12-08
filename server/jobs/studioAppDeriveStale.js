// @typecheck strict
/**
 * App Studio derive rules: the job that catches up tables whose derived values may be behind.
 *
 * A write that could not derive its rows marks the table stale; each pass starts the rules over
 * the oldest marked tables (appStudio/derive/deriveStalePass.mts says which and when).
 *
 * Behind a Postgres advisory lock (one replica per pass) and the apps module gate. Every 60 s
 * (STUDIO_DERIVE_STALE_INTERVAL_MS, at least 1 s). The job store answers busy for a table that
 * already has a job, so two passes never run the rules twice over one table.
 *
 * The pass is handed in by whoever starts the job (boot/startupJobs.js): jobs/ sits below the
 * App Studio feature and does not require it (server/layering.test.js).
 */

'use strict';

const { pool } = require('../db');
const log = require('../telemetry/log');
const { createLockedTick } = require('./lib/workerPool');
const { envInt } = require('../utils/envNumber.mts');

const LOCK_KEY = 0xBEEF11D;
const DEFAULT_INTERVAL_MS = 60 * 1000;
const MIN_INTERVAL_MS = 1000;
const BOOT_DELAY_MS = 45 * 1000;

/** @type {NodeJS.Timeout | null} */
let _timer = null;

/** How often the job looks: STUDIO_DERIVE_STALE_INTERVAL_MS, never under a second. */
function intervalMs() {
    return envInt('STUDIO_DERIVE_STALE_INTERVAL_MS', DEFAULT_INTERVAL_MS, { min: MIN_INTERVAL_MS });
}

/** @typedef {() => Promise<{ marks: number, started: number, skipped: number, dropped: number }>} Pass  one pass (deriveStalePass.mts staleDerivePass) */

/**
 * One pass with the feature's `pass`.
 * @param {Pass} pass
 */
async function stalePass(pass) {
    const out = await pass();
    if (out.marks) log.info(`[StudioDeriveStale] ${out.marks} stale table(s): ${out.started} started, ${out.skipped} skipped, ${out.dropped} dropped`);
    return out;
}

/**
 * Mount the interval and the boot tick behind the runtime module gate. `gate` is a test seam.
 * @param {{ pass: Pass, gate?: Function }} opts
 */
function start({ pass, gate }) {
    if (_timer) return;
    const tick = createLockedTick({
        pool,
        lockKey: LOCK_KEY,
        job: 'studio_derive_stale',
        label: 'StudioDeriveStale',
        run: async () => { await stalePass(pass); return true; },
    });
    const moduleGatedTick = gate || require('../modules').moduleGatedTick;
    const gatedTick = moduleGatedTick('apps', tick, 'studioDeriveStale');
    _timer = setInterval(() => {
        gatedTick().catch((/** @type {{ message?: unknown }} */ e) => log.warn('[StudioDeriveStale] tick error:', e && e.message));
    }, intervalMs());
    _timer.unref?.();
    setTimeout(() => {
        gatedTick().catch((/** @type {{ message?: unknown }} */ e) => log.warn('[StudioDeriveStale] boot tick error:', e && e.message));
    }, BOOT_DELAY_MS).unref?.();
}

function stop() {
    if (_timer) clearInterval(_timer);
    _timer = null;
}

module.exports = { start, stop, stalePass, intervalMs, LOCK_KEY };
