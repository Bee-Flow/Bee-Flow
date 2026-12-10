// @typecheck strict
'use strict';

// The schedule of a connector sync, split out of connectorSync.js (which re-exports it).

/** @typedef {{ cron?: string | null, tz?: string | null, everyMinutes?: number }} SyncSchedule */
/** @typedef {{ schedule?: unknown, refreshOnView?: boolean } | null | undefined} SyncBlock */
/** @typedef {{ lastRunAt?: string | number | Date | null, status?: string | null } | null | undefined} SyncState */

const dataModel = require('./dataModel');

// Fallback cadence when a sync block carries no schedule: often enough to feel
// live, rare enough that an idle app costs nothing.
const DEFAULT_SYNC_MINUTES = 60;

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * When should this connector run again? The scheduling rules now live in `core/scheduling/nextRun.js`, because a
 * second scheduler needs them: knowledge-base source refresh
 * (`core/kb/sources`), and `core/` may not require a product feature.
 *
 * `nextRunFor` below stays as an adapter — it holds the two things only this
 * feature knows, the connector's `sync.schedule` shape and the per-kind
 * cadence floor from the app data model — so every caller and every pinned
 * test here is untouched, and there is ONE definition of what a backoff is
 * rather than two that drift.
 */
const { nextRunFor: coreNextRunFor } = require('../core/scheduling/nextRun');

/**
 * The cadence floor for a connector kind. A mailbox may poll every 2 minutes;
 * everything else keeps the 15-minute floor.
 * @param {string | null} [kind] @returns {number}
 */
function floorFor(kind) {
    return typeof dataModel.minSyncMinutes === 'function'
        ? dataModel.minSyncMinutes(kind ?? '')
        : dataModel.MIN_SYNC_MINUTES;
}

/** @param {SyncBlock} sync @returns {SyncSchedule | null} */
function scheduleOf(sync) {
    return isPlainObject(sync?.schedule) ? /** @type {SyncSchedule} */ (sync.schedule) : null;
}

/** @param {SyncBlock} sync @param {string | null} [kind] @returns {number} */
function intervalMinutes(sync, kind) {
    const every = scheduleOf(sync)?.everyMinutes;
    return typeof every === 'number' && Number.isInteger(every) ? Math.max(floorFor(kind), every) : DEFAULT_SYNC_MINUTES;
}

/**
 * @param {SyncBlock} sync @param {number} [fromTs] @param {string | null} [kind]
 * @param {{ consecutiveErrors?: number, retryAfterMs?: number }} [opts]
 * @returns {string}
 */
function nextRunFor(sync, fromTs = Date.now(), kind = null, { consecutiveErrors = 0, retryAfterMs = 0 } = {}) {
    // The connector's own shape (`sync.schedule` + a per-kind cadence floor
    // that only the app data model knows) adapted onto the shared rules.
    const schedule = scheduleOf(sync);
    return coreNextRunFor(schedule, fromTs, {
        consecutiveErrors,
        retryAfterMs,
        defaultMinutes: DEFAULT_SYNC_MINUTES,
        floorMinutes: floorFor(kind),
    });
}

/** How old may the data be before a view should kick a refresh? @param {SyncBlock} sync @param {string | null} [kind] */
function stalenessMs(sync, kind = null) {
    const schedule = scheduleOf(sync);
    if (schedule && typeof schedule.cron === 'string' && schedule.cron) {
        // A cron schedule has no single interval; treat the minimum cadence as
        // the staleness bound so an on-view refresh can't outpace it.
        return floorFor(kind) * 60_000;
    }
    return intervalMinutes(sync, kind) * 60_000;
}

/**
 * Is this table's data old enough that opening the app should refresh it?
 * @param {SyncState} state @param {SyncBlock} sync @param {number} [now] @param {string | null} [kind]
 */
function isStale(state, sync, now = Date.now(), kind = null) {
    if (!sync || sync.refreshOnView === false) return false;
    if (!state || !state.lastRunAt) return true;              // never synced
    if (state.status === 'running') return false;             // already in flight
    return (now - new Date(state.lastRunAt).getTime()) >= stalenessMs(sync, kind);
}

module.exports = { DEFAULT_SYNC_MINUTES, floorFor, intervalMinutes, nextRunFor, stalenessMs, isStale };
