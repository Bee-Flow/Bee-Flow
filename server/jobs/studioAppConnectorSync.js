// @typecheck
/**
 * App Studio connector sync — the scheduled half of "keep this table filled".
 *
 * Walks studio_app_connector_sync for rows whose next_run_at has passed and runs
 * each through appStudio/connectorSync.syncConnector. The other two triggers
 * (someone opening the app; the owner pressing "Refresh now") call the same
 * engine, so a scheduled refresh does exactly what the owner saw when they
 * tested it.
 *
 * Multi-replica safe via a Postgres advisory lock (the opsMetricsPush pattern
 * every job here follows), plus an in-process in-flight guard (jobs/lib/workerPool.js) so a slow
 * upstream can't stack ticks. Each due row is CLAIMED under the lock (claimSync, which is what
 * actually prevents double-running), and the lock and its pool connection are released BEFORE
 * the syncs run: a tick that waits on slow upstreams holds no connection. Each run holds its own
 * claim and beats it while it writes.
 *
 * The per-tick LIMIT matters: a backlog (say an org enabling twenty connectors
 * at once) drains over several minutes instead of holding the tick — and every
 * other job behind it — for as long as twenty upstream APIs take to answer.
 */

const { pool } = require('../db');
const studioAppDataStore = require('../stores/studioAppDataStore');
const log = require('../telemetry/log');
const { createLockedTick, runWorkerPool } = require('./lib/workerPool');
const { envInt } = require('../utils/envNumber.mts');

const LOCK_KEY = 0xBEEF10C;
const INTERVAL_MS = 60 * 1000;          // the finest schedule granularity is a minute
const BOOT_DELAY_MS = 45 * 1000;
const MAX_PER_TICK = envInt('STUDIO_APP_SYNC_PER_TICK', 20, { min: 1 });
/**
 * How many due syncs run at once.
 *
 * This loop is not strictly serial: otherwise one slow upstream (a Graph call that
 * takes ten seconds) would delay every other connector behind it in the same tick.
 * With mailbox connectors polling every two minutes that head-of-line blocking
 * becomes the difference between "live" and "stuck". Each row is still claimed
 * individually by syncConnector, so running several at once is safe.
 */
const SYNC_CONCURRENCY = envInt('STUDIO_APP_SYNC_CONCURRENCY', 3, { min: 1 });

/** @type {NodeJS.Timeout | null} */
let _timer = null;

/**
 * Run one due sync. Resolves the app + model fresh, because the owner may have
 * edited (or deleted) the connector since the row was scheduled.
 *
 * Exported so the manual "Refresh now" path and the tests can reuse the same
 * resolution logic.
 */
/**
 * @param {{ appId: string, connectorId: string }} state
 * @param {{ claimToken?: string | null, watermark?: string | null, lastRunAt?: string | null, consecutiveErrors?: number } | null} [claim]
 *   the claim this run holds (the tick claimed it); without one syncConnector claims itself
 */
async function syncOne(state, claim = null) {
    const studioAppStore = require('../stores/studioAppStore');
    const connectors = require('../appStudio/connectors');
    const connectorSync = require('../appStudio/connectorSync');

    const app = await studioAppStore.getStudioApp(state.appId);
    if (!app) {
        // The app is gone; the FK cascade will take the row (and the claim) with it.
        return { ok: true, skipped: 'app_gone' };
    }
    const meta = await studioAppDataStore.getDataModel(app.id, app.userId);
    const model = meta?.model || null;
    const connector = connectors.findConnector(model, state.connectorId);

    // The owner removed the connector (or its sync block) — stop scheduling it
    // rather than failing forever against a model that no longer asks for it.
    if (!connector || !connector.sync) {
        await studioAppDataStore.deleteSyncState(state.appId, state.connectorId);
        return { ok: true, skipped: 'no_longer_synced' };
    }

    try {
        const result = await connectorSync.syncConnector(
            { id: app.id, userId: app.userId, organizationId: app.organizationId || null },
            model, connector, { reason: 'schedule', ...(claim ? { claim } : {}) },
        );
        return { ok: true, result };
    } catch (e) {
        // syncConnector already recorded the error and scheduled the retry; the
        // job only needs to report health.
        return { ok: false, error: /** @type {Error} */ (e).message };
    }
}

/**
 * The due syncs, each claimed for this process (a row another replica claimed in between is left
 * out). Under the tick's lock: quick, a list and a conditional update per row.
 */
async function claimDue() {
    const due = await studioAppDataStore.listDueSyncs(MAX_PER_TICK);
    const claimed = [];
    for (const state of due) {
        const claim = await studioAppDataStore.claimSync(state.appId, state.connectorId, state.ownerUserId, { tableKey: state.tableKey });
        if (claim) claimed.push({ state, claim });
    }
    return claimed;
}

// One tick: the advisory lock, the in-flight guard and the job-run metric
// live in jobs/lib/workerPool.js. The claims are made under the lock; the
// syncs run after it, on a pool of workers pulling from one shared cursor so
// a fast item never waits on a slow one.
const processDueSyncs = createLockedTick({
    pool,
    lockKey: LOCK_KEY,
    job: 'studio_app_connector_sync',
    label: 'StudioAppConnectorSync',
    run: claimDue,
    work: async (/** @type {Array<{ state: any, claim: any }>} */ claimed) => {
        let ok = true;
        await runWorkerPool(claimed || [], SYNC_CONCURRENCY, async ({ state, claim }) => {
            // One item failing to load (its app, its model) must not keep the others it shares a worker with from running.
            const r = await syncOne(state, claim).catch((/** @type {Error} */ e) => ({ ok: false, error: e.message }));
            if (!r.ok) ok = false;
        });
        return ok;
    },
});

/**
 * Mount the interval and the boot tick, both behind the runtime module gate,
 * so removing App Studio in the admin Modules panel stops connector syncs on a
 * running pod (BFSF-438). `gate` is a test seam; processDueSyncs stays ungated.
 * @param {{ gate?: Function }} [opts]
 */
function start({ gate } = {}) {
    if (_timer) return;
    const moduleGatedTick = gate || require('../modules').moduleGatedTick;
    const gatedTick = moduleGatedTick('apps', processDueSyncs, 'studioAppConnectorSync');
    log.info(`[StudioAppConnectorSync] started: every ${INTERVAL_MS / 1000}s, up to ${MAX_PER_TICK} per tick, ${SYNC_CONCURRENCY} at a time`);
    _timer = setInterval(() => {
        gatedTick().catch((/** @type {{ message: unknown; }} */ e) => log.warn('[StudioAppConnectorSync] tick error:', e && e.message));
    }, INTERVAL_MS);
    _timer.unref?.();
    setTimeout(() => {
        gatedTick().catch((/** @type {{ message: unknown; }} */ e) => log.warn('[StudioAppConnectorSync] boot tick error:', e && e.message));
    }, BOOT_DELAY_MS).unref?.();
}

module.exports = { start, processDueSyncs, syncOne, LOCK_KEY, MAX_PER_TICK };
