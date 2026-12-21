// @typecheck
/**
 * Connector → table sync state (claim, finish, due list, reconcile against the
 * saved model) and the outbound e-mail ledger.
 */

const crypto = require('crypto');
const { run, getOne, getAll, withTransaction } = require('../../db');
const { initDB } = require('./schema');
const { toIso } = require('./rowMappers');
const { getDialect } = require('../../utils/engineFlag');

// ── Connector sync state ────────────────────────────────────────────
//
// One row per (app, connector) that materialises into a table. Holds the things
// a refresh needs to be INCREMENTAL and IDEMPOTENT across replicas: when it last
// ran, when it is next due, and the high-watermark reached so far.
//
// The claim is a conditional UPDATE rather than a read-then-write, so two
// replicas ticking at the same second cannot both start the same sync. A crashed
// run would otherwise hold `running` forever, so a claim older than
// SYNC_STALE_MS is reclaimable. `started_at` is the claim's clock: a running sync
// moves it with touchSync (the heartbeat of a mailbox file import,
// appStudio/mailboxFileImportAttempt.mts), so a sync that is still running is never
// claimed a second time, and one that crashed is claimable SYNC_STALE_MS after it
// was last heard from. Each claim gets its own token (`claim_token`), and only the
// holder of the current token can move the clock.

const SYNC_STALE_MS = 15 * 60 * 1000;

function mapSyncRow(r) {
    if (!r) return null;
    return {
        appId: r.app_id,
        connectorId: r.connector_id,
        ownerUserId: r.owner_user_id,
        tableKey: r.table_key || null,
        status: r.status || 'idle',
        lastRunAt: toIso(r.last_run_at),
        nextRunAt: toIso(r.next_run_at),
        startedAt: toIso(r.started_at),
        watermark: r.watermark || null,
        rowsWritten: parseInt(r.rows_written) || 0,
        lastError: r.last_error || null,
        lastErrorCode: r.last_error_code || null,
        consecutiveErrors: parseInt(r.consecutive_errors) || 0,
        // The last run read more rows than one run writes (connectorSync.js MAX_SYNC_ROWS): the rest follow.
        truncated: r.truncated === true || r.truncated === 't',
    };
}

async function getSyncState(appId, connectorId) {
    await initDB();
    const r = await getOne(
        `SELECT * FROM studio_app_connector_sync WHERE app_id = $1 AND connector_id = $2`,
        [appId, connectorId],
    );
    return mapSyncRow(r);
}

async function listSyncStates(appId) {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM studio_app_connector_sync WHERE app_id = $1 ORDER BY connector_id`, [appId],
    );
    return (rows || []).map(mapSyncRow);
}

/**
 * Claim a sync for this process. Returns the claimed state with the claim's own
 * `claimToken` (what touchSync needs; the state the API shows never carries it),
 * or null when another replica (or an earlier tick in this one) already owns it.
 * Creates the row on first use, so a connector never needs an explicit "register" step.
 */
async function claimSync(appId, connectorId, ownerUserId, { tableKey = null } = {}) {
    await initDB();
    const staleBefore = new Date(Date.now() - SYNC_STALE_MS).toISOString();
    const r = await getOne(
        `INSERT INTO studio_app_connector_sync (app_id, connector_id, owner_user_id, table_key, status, started_at, claim_token)
         VALUES ($1, $2, $3, $4, 'running', NOW(), $6)
         ON CONFLICT (app_id, connector_id) DO UPDATE
            SET status = 'running', started_at = NOW(), table_key = COALESCE($4, studio_app_connector_sync.table_key), claim_token = $6, updated_at = NOW()
          WHERE studio_app_connector_sync.status <> 'running'
             OR studio_app_connector_sync.started_at IS NULL
             OR studio_app_connector_sync.started_at < $5
         RETURNING *`,
        [appId, connectorId, ownerUserId, tableKey, staleBefore, crypto.randomUUID()],
    );
    const state = mapSyncRow(r);
    // A failed first attempt updates last_run_at for scheduling. The private
    // claim must still suppress backfill actions until the first success.
    if (state && r.thread_progress?.pendingInitial) {
        return { ...state, lastRunAt: null, claimToken: r.claim_token || null, threadProgress: null };
    }
    return state && { ...state, claimToken: r.claim_token || null, threadProgress: r.thread_progress || null };
}

/**
 * The heartbeat of a running sync: moves its claim's clock (`started_at`) to now,
 * so the claim lapses only SYNC_STALE_MS after the last beat. Only the claim with
 * this token, and only while it is running: a worker whose claim was taken over,
 * or that already finished, moves nothing. Answers whether the claim is still held.
 * @param {string} appId
 * @param {string} connectorId
 * @param {string | null | undefined} claimToken  from claimSync
 * @returns {Promise<boolean>}
 */
async function touchSync(appId, connectorId, claimToken) {
    if (!claimToken) return false;
    await initDB();
    const r = await getOne(
        `UPDATE studio_app_connector_sync SET started_at = NOW()
          WHERE app_id = $1 AND connector_id = $2 AND status = 'running' AND claim_token = $3
          RETURNING connector_id`,
        [appId, connectorId, claimToken],
    );
    return Boolean(r);
}

/**
 * Release a claim, recording the outcome and when the next run is due.
 *
 * Only the claim with `claimToken` finishes: a run whose claim lapsed and was taken over by a
 * newer run (SYNC_STALE_MS) writes nothing, so it can never put back an older watermark over the
 * one the newer run reached. Answers null then. (Without a token, as before: the row is finished.)
 * `errorCode`: the code of the failure (the editor shows a sentence per code); `truncated`: the run
 * left rows for the next one.
 * @param {string} appId
 * @param {string} connectorId
 * @param {{ status?: string, watermark?: any, rowsWritten?: number, nextRunAt?: string|Date, error?: string | null, errorCode?: string | null, consecutiveErrors?: number, truncated?: boolean, claimToken?: string | null, threadProgress?: Record<string, unknown> | null }} [opts]
 */
async function finishSync(appId, connectorId, { status, watermark, rowsWritten, nextRunAt, error, errorCode, consecutiveErrors, truncated, claimToken, threadProgress } = {}) {
    await initDB();
    // The streak counter is what lets the caller widen the retry gap. Passing
    // null keeps whatever is stored, so an older caller that doesn't know about
    // it can't accidentally reset a back-off.
    const streak = Number.isInteger(consecutiveErrors) ? consecutiveErrors : null;
    const failed = status === 'error';
    const r = await getOne(
        `UPDATE studio_app_connector_sync
            SET status = $3,
                last_run_at = NOW(),
                started_at = NULL,
                claim_token = NULL,
                next_run_at = $4,
                watermark = COALESCE($5, watermark),
                rows_written = $6,
                last_error = $7,
                last_error_code = $9,
                consecutive_errors = COALESCE($8, consecutive_errors),
                truncated = $10,
                thread_progress = CASE
                    WHEN $3 = 'error' AND last_run_at IS NULL AND thread_progress IS NULL THEN '{"pendingInitial":true}'::jsonb
                    WHEN $3 = 'ok' AND thread_progress->>'pendingInitial' = 'true' THEN $12::jsonb
                    ELSE COALESCE($12::jsonb, thread_progress) END,
                updated_at = NOW()
          WHERE app_id = $1 AND connector_id = $2
            AND ($11::text IS NULL OR claim_token = $11)
          RETURNING *`,
        [appId, connectorId, failed ? 'error' : 'ok',
         nextRunAt || null, watermark ?? null, parseInt(String(rowsWritten)) || 0,
         error ? String(error).slice(0, 500) : null, streak,
         failed ? String(errorCode || 'sync_failed').slice(0, 64) : null, truncated === true, claimToken || null,
         !failed && claimToken && threadProgress ? JSON.stringify(threadProgress) : null],
    );
    return mapSyncRow(r);
}

/**
 * Syncs whose next_run_at has passed. The background job walks this; the LIMIT
 * bounds one tick so a backlog drains over several minutes instead of stalling
 * the tick (and every other job behind it).
 *
 * Only the syncs of apps on the engine this server runs (`engine`, by default
 * utils/engineFlag). An app that has not moved to it yet (the move at start is
 * still running, or failed and waits for the next start) cannot be written by
 * this server: its sync stays due, uncounted, and runs on the first tick after
 * the app has moved. Listing it would fail the sync on every tick, and the
 * mailbox file import turns repeated failures into a skipped file.
 * @param {number} [limit]
 * @param {{ engine?: string }} [opts]
 */
async function listDueSyncs(limit = 25, { engine = getDialect() } = {}) {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM studio_app_connector_sync s
          WHERE s.next_run_at IS NOT NULL AND s.next_run_at <= NOW()
            AND (s.status <> 'running' OR s.started_at IS NULL OR s.started_at < $2)
            AND EXISTS (SELECT 1 FROM studio_apps a WHERE a.id = s.app_id AND a.engine = $3)
          ORDER BY s.next_run_at ASC
          LIMIT $1`,
        [Math.max(1, Math.min(200, parseInt(limit) || 25)), new Date(Date.now() - SYNC_STALE_MS).toISOString(), engine],
    );
    return (rows || []).map(mapSyncRow);
}

/**
 * Append one outbound message to the ledger.
 * @param {{ appId?: string, connectorId?: string, viewerUserId?: string, effectiveUserId?: string, toMasked?: string, subject?: string, providerMessageId?: string, threadKey?: string, dlpOutcome?: string }} [opts]
 */
async function logEmailSend({
    appId, connectorId, viewerUserId, effectiveUserId,
    toMasked, subject, providerMessageId, threadKey, dlpOutcome,
} = {}) {
    await initDB();
    await run(
        `INSERT INTO studio_app_email_log
            (app_id, connector_id, viewer_user_id, effective_user_id, to_masked, subject, provider_message_id, thread_key, dlp_outcome)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [appId, connectorId, viewerUserId || null, effectiveUserId || null,
         toMasked || null, subject || null, providerMessageId || null, threadKey || null, dlpOutcome || null],
    );
}

/** The app's outbound history, newest first. */
async function listEmailSends(appId, { limit = 100 } = {}) {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM studio_app_email_log WHERE app_id = $1 ORDER BY sent_at DESC LIMIT $2`,
        [appId, Math.max(1, Math.min(500, parseInt(limit) || 100))],
    );
    return (rows || []).map((r) => ({
        id: String(r.id),
        connectorId: r.connector_id,
        viewerUserId: r.viewer_user_id || null,
        effectiveUserId: r.effective_user_id || null,
        toMasked: r.to_masked || null,
        subject: r.subject || null,
        providerMessageId: r.provider_message_id || null,
        threadKey: r.thread_key || null,
        dlpOutcome: r.dlp_outcome || null,
        sentAt: toIso(r.sent_at),
    }));
}

/** Forget a connector's sync state and its import log (the connector or its table was removed). */
// stepwise: the import log is derived data that nothing joins on; a failure between the two deletes leaves log rows the next removal clears
async function deleteSyncState(appId, connectorId) {
    await initDB();
    await run(`DELETE FROM studio_app_connector_sync WHERE app_id = $1 AND connector_id = $2`, [appId, connectorId]);
    await run(`DELETE FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = $2`, [appId, connectorId]);
    await run(`DELETE FROM studio_app_mail_import_rows WHERE app_id = $1 AND connector_id = $2`, [appId, connectorId]);
}

/**
 * Bring the sync rows in line with the model that was just saved.
 *
 * A connector that fills a table needs a row here before the background job can
 * ever see it — `listDueSyncs` selects on `next_run_at`, and until this ran the
 * ONLY thing that created a row was a sync actually starting. That is a deadlock:
 * a freshly configured schedule would never fire on its own, so the table stayed
 * empty until someone happened to open the app or press "Refresh now" — and
 * silently forever if they turned on-view refresh off.
 *
 * Seeding `next_run_at = NOW()` means saving the model IS the trigger for the
 * first fill; the job picks it up on its next tick (≤60s). Existing rows are left
 * alone so an in-flight run and its watermark survive a model edit.
 *
 * @param {string[]} syncedConnectorIds  ids of connectors that carry a sync block
 * @returns {Promise<{ seeded: string[], removed: number }>}
 */
// stepwise: the import log is derived data that nothing joins on; the delete that follows the state delete is repeated by the next save
async function reconcileSyncStates(appId, ownerId, syncedConnectorIds = []) {
    await initDB();
    const wanted = [...new Set((syncedConnectorIds || []).filter((id) => typeof id === 'string' && id))];

    // Drop rows for connectors that no longer fill a table.
    let removed = 0;
    if (wanted.length) {
        const res = await run(
            `DELETE FROM studio_app_connector_sync WHERE app_id = $1 AND NOT (connector_id = ANY($2::text[]))`,
            [appId, wanted],
        );
        removed = res?.rowCount || 0;
        await run(`DELETE FROM studio_app_mail_file_imports WHERE app_id = $1 AND NOT (connector_id = ANY($2::text[]))`, [appId, wanted]);
        await run(`DELETE FROM studio_app_mail_import_rows WHERE app_id = $1 AND NOT (connector_id = ANY($2::text[]))`, [appId, wanted]);
    } else {
        const res = await run(`DELETE FROM studio_app_connector_sync WHERE app_id = $1`, [appId]);
        removed = res?.rowCount || 0;
        await run(`DELETE FROM studio_app_mail_file_imports WHERE app_id = $1`, [appId]);
        await run(`DELETE FROM studio_app_mail_import_rows WHERE app_id = $1`, [appId]);
    }

    // Seed the ones we've never seen, due immediately.
    const seeded = [];
    for (const connectorId of wanted) {
        const row = await getOne(
            `INSERT INTO studio_app_connector_sync (app_id, connector_id, owner_user_id, status, next_run_at)
             VALUES ($1, $2, $3, 'idle', NOW())
             ON CONFLICT (app_id, connector_id) DO NOTHING
             RETURNING connector_id`,
            [appId, connectorId, ownerId],
        );
        if (row) seeded.push(row.connector_id);
    }
    return { seeded, removed };
}

/** The non-empty strings of a list, each once. @param {unknown} list @returns {string[]} */
const idList = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => typeof id === 'string' && id))];

/**
 * Make the next sync of these connectors a FIRST run that refills from the lookback window:
 * the watermark and `last_run_at` are cleared and the run is due now. The connector stays
 * scheduled (the row is kept or created, never deleted) and a run that is in flight keeps its
 * claim. Used after the app's tables were emptied. Returns how many connectors were reset.
 *
 * `forget`: the tables that were emptied and the connectors whose file import writes into one of
 * them. Their import log goes, and the row ledger of those tables: the log is what tells a later
 * import that a file is in the table already, and after the emptying it is not. In the same
 * transaction as the reset.
 * @param {string} appId
 * @param {string} ownerId
 * @param {string[]} connectorIds
 * @param {{ connectorIds?: string[], tableIds?: string[] } | null} [forget]
 */
async function resetSyncStates(appId, ownerId, connectorIds = [], forget = null) {
    await initDB();
    const ids = idList(connectorIds);
    const importers = idList(forget?.connectorIds);
    const tableIds = idList(forget?.tableIds);
    if (!ids.length && !importers.length && !tableIds.length) return 0;
    await withTransaction(async (/** @type {{ query: (sql: string, params: unknown[]) => Promise<unknown> }} */ client) => {
        for (const connectorId of ids) {
            await client.query(
                `INSERT INTO studio_app_connector_sync (app_id, connector_id, owner_user_id, status, next_run_at)
                 VALUES ($1, $2, $3, 'idle', NOW())
                 ON CONFLICT (app_id, connector_id) DO UPDATE
                    SET watermark = NULL, thread_progress = NULL, last_run_at = NULL, next_run_at = NOW(), rows_written = 0,
                        last_error = NULL, consecutive_errors = 0, updated_at = NOW()`,
                [appId, connectorId, ownerId],
            );
        }
        if (importers.length) await client.query('DELETE FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = ANY($2::text[])', [appId, importers]);
        if (tableIds.length) await client.query('DELETE FROM studio_app_mail_import_rows WHERE app_id = $1 AND table_id = ANY($2::text[])', [appId, tableIds]);
    });
    return ids.length;
}

/**
 * After a model save: forget what the file imports logged for tables missing from the model (a
 * table deleted, or made anew under a new id). The log of a connector whose file import points at
 * a table that is gone, and the row ledger of every table that is gone. A connector that imports
 * into a table of the model keeps its log. Answers how many log entries went.
 * @param {string} appId
 * @param {{ tableIds: string[], importers: Array<{ connectorId: string, tableId: string }> }} model
 */
async function forgetImportsOfGoneTables(appId, { tableIds, importers }) {
    await initDB();
    const tables = idList(tableIds);
    const orphaned = idList((importers || []).filter((c) => !tables.includes(c.tableId)).map((c) => c.connectorId));
    return withTransaction(async (/** @type {{ query: (sql: string, params: unknown[]) => Promise<{ rowCount?: number | null }> }} */ client) => {
        const res = orphaned.length
            ? await client.query('DELETE FROM studio_app_mail_file_imports WHERE app_id = $1 AND connector_id = ANY($2::text[])', [appId, orphaned])
            : null;
        await client.query('DELETE FROM studio_app_mail_import_rows WHERE app_id = $1 AND NOT (table_id = ANY($2::text[]))', [appId, tables]);
        return res?.rowCount || 0;
    });
}

module.exports = {
    getSyncState,
    listSyncStates,
    claimSync,
    touchSync,
    finishSync,
    listDueSyncs,
    deleteSyncState,
    reconcileSyncStates,
    resetSyncStates,
    forgetImportsOfGoneTables,
    SYNC_STALE_MS,
    logEmailSend,
    listEmailSends,
};
