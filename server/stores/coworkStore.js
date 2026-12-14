// @typecheck
/**
 * Cowork Store — scheduled work items and their execution history.
 *
 * Cowork is what the Chat ⇄ Work switch produces: a brief that Bee Flow goes
 * off and runs, once or on a repeat, and reports back on.
 *
 * This store deliberately exposes the *same* execution surface as
 * `aiTaskStore` (markRunning / markCompleted / markError / advanceSchedule /
 * updateTask) so `aiTaskRunner.executeTask` can drive a cowork schedule
 * without a second copy of the runner. Everything the runner needs is here;
 * everything extra — the per-run history rows — is a side effect of those same
 * three mark* calls, so the runner never has to know history exists.
 *
 * When an item runs next is ./coworkClock.mts, on the item's own calendar (./coworkNextRun.mts).
 */

const crypto = require('crypto');
const { run, getOne, getAll, withTransaction } = require('../db');
const { makeStoreInit } = require('./lib/storeInit');
const { buildUpdate } = require('./lib/sqlBuilder');
const { runDdl } = require('./lib/_ddl');
const log = require('../telemetry/log');
const { SCHEDULE_FIELDS, rowToSchedule, rowToRun, deriveProducedOutput, insertValues } = require('./coworkRows');
const { changesBrief, keepBriefBefore } = require('./coworkBrief.mts');
const { anchorAfter } = require('./coworkClock.mts');
const { HELD_ONE_OFF } = require('./coworkSetup.mts');
const { NEUTRAL_ENDS, STOPPED_STATUS } = require('./coworkRunCodes.mts');
const coworkReviews = require('./coworkReviews.mts').makeCoworkReviews({ ready: () => initDB() });
const coworkMailDrafts = require('./coworkMailDrafts.mts').makeCoworkMailDrafts({ ready: () => initDB() });
const runClose = require('./coworkRunClose.mts').makeRunClose({ ready: () => initDB() });
const coworkClock = require('./coworkClock.mts').makeCoworkClock({ ready: () => initDB() }); // its next moment, and the end of a one-off
const coworkRunLive = require('./coworkRunLive.mts').makeCoworkRunLive({ ready: () => initDB(), passMoment: coworkClock.passMoment }); // what is on the go, and its Stop
// The claim of one attempt, and giving it back (./coworkClaims.mts).
const { markRunning, releaseRun } = require('./coworkClaims.mts').makeCoworkClaims({ ready: () => initDB() });
const { RUN_COLUMNS } = require('./ddl/cowork-review-2026-11');
const { PLAN_DDL } = require('./ddl/cowork-plans-2026-11');
const { makeCoworkPlans, makeCoworkPlanJourneys } = require('./coworkPlans.mts');
const coworkPlans = makeCoworkPlans({ ready: () => initDB() }); // the plan of an item, as approved
const coworkJourneys = makeCoworkPlanJourneys({ ready: () => initDB() }); // the journeys of its runs

// The schema lives in ../migrations/cowork-2026-08.js and is applied from here
// (same convention as studioAppStore) so a plain `npm run db:migrate` — which
// only loads stores — brings the tables in.
const initDB = makeStoreInit('CoworkStore', _initDB);

async function _initDB() {
    await require('./ddl/cowork-2026-08').up();
    // CW-13: `produced_output` as its OWN fact alongside `status`.
    //
    // A run that had nothing to report is SUCCESSFUL — it is only empty. Without
    // this column the history cannot tell the two apart: both are
    // status='success', and the screen had to guess the difference from the result text.
    // That guessing should happen once, when the run is closed,
    // and then be stored.
    //
    // NULL is a THIRD value and deliberately not FALSE: rows from before this
    // column simply do not know. Back-filling them as "nothing produced" would
    // invent a statement about the past; the UI reads NULL as
    // unknown and falls back to the text for that.
    //
    // A new column belongs in the idempotent boot DDL of its own store, and
    // then via runDdl — not in a loose migration file and not in a
    // silent catch (boot/bootMigrations.test.js explains that rule).
    await runDdl('coworkStore', [
        `ALTER TABLE cowork_runs ADD COLUMN IF NOT EXISTS produced_output BOOLEAN`,
        // A retry can arrive on another server while the original response is still in flight.
        `ALTER TABLE cowork_schedules ADD COLUMN IF NOT EXISTS creation_key_hash TEXT`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_cowork_creation_key ON cowork_schedules(user_id, creation_key_hash) WHERE creation_key_hash IS NOT NULL`,
        // The review queue and the per-run activity.
        ...RUN_COLUMNS,
        ...PLAN_DDL, // plans: the approved plan of an item, the automation run behind a run of one
    ]);
    log.info('[CoworkStore] PostgreSQL initialized');
}

// ── CRUD ────────────────────────────────────────────────

const creationHash = (/** @type {string} */ key) => crypto.createHash('sha256').update(key).digest('hex');

/** Recovery after a lost response must never reveal an assignment of another account.
 * @param {string} userId
 * @param {string} key
 * @returns {Promise<string | null>} */
async function getCreationId(userId, key) {
    await initDB();
    const row = await getOne('SELECT id FROM cowork_schedules WHERE user_id = $1 AND creation_key_hash = $2', [userId, creationHash(key)]);
    return row?.id ?? null;
}

/** A duplicate confirmation returns null so no caller starts work or connects a mailbox twice. */
async function createSchedule(fields, creationKey = '') {
    await initDB();
    const { userId, title, nextRunAt } = fields;
    const id = crypto.randomUUID();
    const keyHash = creationKey ? creationHash(creationKey) : null;
    const inserted = await run(
        `INSERT INTO cowork_schedules
           (id, user_id, title, prompt, repeat_interval, next_run_at, model_tier,
            timezone, tools_enabled, agent_id, days_of_week, time_of_day, enabled_apps,
            trigger_kind, trigger_json, setup_state, setup_json, independence, anchor_day, creation_key_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         ON CONFLICT (user_id, creation_key_hash) WHERE creation_key_hash IS NOT NULL DO NOTHING`,
        [id, userId, ...insertValues(fields), fields.initialSetup?.state ?? null, fields.initialSetup?.json ?? null, fields.initialSetup?.independence ?? null, fields.anchorDay ?? null, keyHash],
    );
    if (keyHash && inserted.rowCount === 0) return null;
    log.info(`[CoworkStore] Created "${title}" for user ${userId}, next run: ${nextRunAt}`);
    return getSchedule(id);
}

/**
 * @param {string} id
 */
async function getSchedule(id) {
    await initDB();
    return rowToSchedule(await getOne('SELECT * FROM cowork_schedules WHERE id = $1', [id]));
}

/**
 * @param {string} userId
 */
async function getSchedules(userId) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM cowork_schedules WHERE user_id = $1 ORDER BY created_at DESC',
        [userId],
    );
    return rows.map(rowToSchedule);
}

/** @typedef {{ isActive?: boolean, lastStatus?: string, inactiveReason?: string | null, nextRunAt?: unknown, repeatInterval?: unknown, timezone?: unknown }} ItemUpdates */

/**
 * What an update writes besides its own fields: an item that is switched on has no reason to be off and no sign-in to
 * wait for; one that is switched off says why, or nothing (only its owner's own pause is 'owner', and says so).
 * @param {ItemUpdates} updates
 */
function extraSetOf(updates) {
    /** @type {string[]} */
    const set = [];
    if (updates.isActive === true && updates.lastStatus === undefined) set.push("last_status = CASE WHEN last_status = 'needs_reauth' THEN 'pending' ELSE last_status END");
    if (updates.isActive === true) set.push('inactive_reason = NULL');
    else if (updates.isActive === false && updates.inactiveReason === undefined) set.push(`inactive_reason = ${updates.lastStatus === 'needs_reauth' ? "'sign_in'" : 'NULL'}`);
    return set;
}

/**
 * An update of an item, with what else it means: new instructions first write down what they were (./coworkBrief.mts),
 * and a new moment is the one its day of the month is counted from (./coworkClock.mts anchorAfter).
 * @param {string} id
 * @param {ItemUpdates & Record<string, unknown>} updates
 * @param {import('./coworkClock.mts').PauseState} [expected]
 */
async function updateSchedule(id, updates, expected) {
    await initDB();
    /** @type {Array<{ col: string, value: string | boolean }>} */
    const where = [{ col: 'id', value: id }];
    // Older rows can have no reason, or be over by their dates alone. Compare their derived state under lock.
    const derived = expected === 'ended' || expected === 'unspecified';
    if (expected) where.push({ col: 'is_active', value: expected === 'active' });
    if (expected && expected !== 'active' && !derived) where.push({ col: 'inactive_reason', value: expected });
    const built = buildUpdate({
        table: 'cowork_schedules',
        updates,
        columnMap: SCHEDULE_FIELDS,
        extraSet: extraSetOf(updates),
        // A newer review or access hold must survive a resume from an out-of-date list.
        where,
        quoteCols: true,
    });
    if (!built) return false;
    if (!derived && !changesBrief(updates) && updates.nextRunAt === undefined) return (await run(built.sql, built.params)).rowCount > 0;
    return withTransaction(async (client) => {
        const { rows: [row] } = await client.query('SELECT * FROM cowork_schedules WHERE id = $1 FOR UPDATE', [id]);
        if (!row) return false;
        if (expected && (row.is_active ? 'active' : rowToSchedule(row)?.inactiveReason ?? 'unspecified') !== expected) return false;
        await keepBriefBefore(client, row, updates);
        if (updates.nextRunAt !== undefined) await client.query('UPDATE cowork_schedules SET anchor_day = $2 WHERE id = $1', [id, anchorAfter(row, updates)]);
        return (await client.query(built.sql, built.params)).rowCount > 0;
    });
}

/**
 * @param {string} id
 * @param {{ onlySetup?: boolean }} [options]
 */
async function deleteSchedule(id, { onlySetup = false } = {}) {
    await initDB();
    const owned = await ownAutomationIds(id);
    // cowork_runs cascades on the FK — the history goes with the schedule. So do the
    // automations Cowork made for it (its plan, earlier plans, a goal's check): their
    // cowork_schedule_id cascades in this same statement. An automation its owner chose
    // as the steps themselves names no item and stays.
    // Check at the point of deletion: approval in another tab can race a retry.
    const guard = onlySetup ? ` AND setup_state IN ('wanted', 'failed') AND plan_id IS NULL
        AND run_count = 0 AND last_run_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM cowork_runs WHERE schedule_id = $1)
        AND NOT EXISTS (SELECT 1 FROM cowork_plan_jobs WHERE schedule_id = $1 AND status = 'running')` : '';
    const { rowCount } = await run('DELETE FROM cowork_schedules WHERE id = $1' + guard, [id]);
    if (rowCount > 0) await purgeUsageIndexes(owned);
    return rowCount > 0;
}

/**
 * The automations Cowork made for this item. Read before the delete, only for the
 * usage indexes below: the delete itself does not depend on it. An automation
 * schema that is not there yet (the Cowork store on its own) has none.
 * @param {string} id
 * @returns {Promise<string[]>}
 */
async function ownAutomationIds(id) {
    try {
        const rows = await getAll('SELECT id FROM automations WHERE cowork_schedule_id = $1', [id]);
        return rows.map((r) => String(r.id));
    } catch (e) {
        log.warn(`[CoworkStore] automations of ${id} not read: ${/** @type {Error} */ (e).message}`);
        return [];
    }
}

/**
 * Stepwise after the delete, on purpose: the datatable "used by" index and the app
 * button index have no foreign key to automations, so the cascade cannot reach them,
 * and a failure there must not bring the item back. The trash purge cleans the same
 * two after a hard delete (jobs/automationTrashPurge.js).
 * @param {string[]} automationIds
 */
async function purgeUsageIndexes(automationIds) {
    for (const automationId of automationIds) {
        try {
            await require('./datatableStore').purgeUsageForAutomation(automationId);
            await require('./automationUsageStore').purgeUsageOfAutomation(automationId);
        } catch (e) {
            log.warn(`[CoworkStore] usage of automation ${automationId} not purged: ${/** @type {Error} */ (e).message}`);
        }
    }
}

/**
 * @param {string} userId
 */
async function getScheduleCount(userId) {
    await initDB();
    const r = await getOne(
        'SELECT COUNT(*)::int AS count FROM cowork_schedules WHERE user_id = $1',
        [userId],
    );
    return r?.count || 0;
}

async function deleteUserSchedules(userId) {
    await initDB();
    const { rowCount } = await run('DELETE FROM cowork_schedules WHERE user_id = $1', [userId]);
    if (rowCount > 0) log.info(`[CoworkStore] Deleted ${rowCount} schedule(s) for user ${userId}`);
    return rowCount;
}

/** @typedef {(schedule: NonNullable<ReturnType<typeof rowToSchedule>>) => Promise<unknown>} MailTriggerSync */

/** @type {MailTriggerSync | null} The automation feature's subscription sync, set at boot (a store may not require it). */
let mailTriggerSync = null;

/** @param {MailTriggerSync | null} fn */
function setMailTriggerSync(fn) { mailTriggerSync = fn; }

/**
 * Un-pause everything this user's expired integration took down, i.e. rows
 * left inactive with last_status='needs_reauth'. Called from the OAuth
 * callbacks once they have reconnected; the runner picks them up on the next
 * minute tick. Mirrors aiTaskStore.resumeNeedsReauthForUser — cowork must be
 * wired into that path, or a reconnected user's schedules stay paused for
 * good. Returns how many were resumed.
 * @param {string} userId
 * @param {MailTriggerSync | null} [syncMailTrigger] defaults to the one set at boot; with none, mail triggers stay paused
 */
async function resumeNeedsReauthForUser(userId, syncMailTrigger = mailTriggerSync) {
    await initDB();
    // A mail trigger is only alive with its subscription: it is resumed by the
    // sync (best effort), and stays paused when that fails.
    const { rowCount } = await run(
        `UPDATE cowork_schedules
         SET is_active = TRUE, last_status = 'pending', inactive_reason = NULL
         WHERE user_id = $1 AND is_active = FALSE AND last_status = 'needs_reauth'
           AND trigger_kind IS DISTINCT FROM 'app_event'`,
        [userId],
    );
    let resumed = rowCount || 0;
    if (!syncMailTrigger) return resumed;
    const events = await getAll(
        `SELECT * FROM cowork_schedules
         WHERE user_id = $1 AND is_active = FALSE AND last_status = 'needs_reauth'
           AND trigger_kind = 'app_event'`,
        [userId],
    );
    for (const row of events) {
        const schedule = rowToSchedule(row);
        try {
            await syncMailTrigger({ ...schedule, isActive: true });
            await run(
                `UPDATE cowork_schedules SET is_active = TRUE, last_status = 'pending', inactive_reason = NULL WHERE id = $1`,
                [row.id],
            );
            resumed += 1;
        } catch (err) {
            log.warn(`[Cowork] mail trigger ${row.id} stays paused after reconnect: ${/** @type {Error} */ (err).message}`);
        }
    }
    return resumed;
}

// ── Execution history ───────────────────────────────────

/**
 * Runs for one schedule, newest first. `limit`/`offset` are clamped here
 * rather than trusted from the query string.
 * @param {string} scheduleId
 */
async function listRuns(scheduleId, { limit = 25, offset = 0 } = {}) {
    await initDB();
    const lim = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const off = Math.max(Number(offset) || 0, 0);
    const rows = await getAll(
        `SELECT * FROM cowork_runs
         WHERE schedule_id = $1
         ORDER BY started_at DESC
         LIMIT $2 OFFSET $3`,
        [scheduleId, lim, off],
    );
    return rows.map(rowToRun);
}

/**
 * The start time of the run that this schedule NOW has open, or null (CW-06).
 *
 * The source is the open history row (`finished_at IS NULL`), not
 * `last_status = 'running'`: those two can drift apart — reapStaleRuns
 * closes a stuck row and sets the schedule back to 'error', and a
 * manual run can start just before the tick. "Running since …" must come from
 * the row that is actually open.
 * @param {string} scheduleId
 */
async function getOpenRunStart(scheduleId) {
    await initDB();
    const r = await getOne(
        `SELECT started_at FROM cowork_runs
          WHERE schedule_id = $1 AND finished_at IS NULL
          ORDER BY started_at DESC LIMIT 1`,
        [scheduleId],
    );
    return r?.started_at ? new Date(r.started_at).toISOString() : null;
}

/**
 * The same for EVERY schedule of one user, in one query: an object
 * `{ scheduleId: ISO time }` with only the schedules that have something open.
 *
 * One query per row would make the list talk to the database N+1 times;
 * this is once, on the existing index (user_id, started_at DESC).
 * @param {string} userId
 */
async function getOpenRunStarts(userId) {
    await initDB();
    const rows = await getAll(
        `SELECT schedule_id, MAX(started_at) AS started_at
           FROM cowork_runs
          WHERE user_id = $1 AND finished_at IS NULL
          GROUP BY schedule_id`,
        [userId],
    );
    const out = {};
    for (const r of rows || []) {
        if (r?.schedule_id && r.started_at) out[r.schedule_id] = new Date(r.started_at).toISOString();
    }
    return out;
}

/**
 * The figures behind one schedule (CW-11): how many attempts are in the STORED
 * history, how many of those succeeded, how many went wrong, and how long
 * an attempt took on average.
 *
 * Two things that the caller must keep apart:
 *
 *   - `total` counts the rows that STILL exist. The retention sweep
 *     (deleteRunsOlderThan, 90 days) removes old rows, so after a year this
 *     is less than the number of times this work has ever run. The lifetime
 *     count sits on the schedule itself (`run_count`) and is what "run 42
 *     times" should say.
 *   - `failed` is "closed and not successful" — so also `needs_reauth`, and also
 *     a status name that is added later. A list of error statuses would
 *     silently strike such a new status as "neither successful nor failed".
 *
 * A running run counts in `total` but in neither of the two outcomes, and does not
 * count in the average: its duration is not yet known.
 * @param {string} scheduleId
 */
async function getRunStats(scheduleId) {
    await initDB();
    const r = await getOne(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'success')::int AS success,
                COUNT(*) FILTER (WHERE finished_at IS NOT NULL AND status NOT IN ('success', 'needs_review', 'waiting', 'stopped'))::int AS failed,
                COUNT(*) FILTER (WHERE status = 'needs_review')::int AS needs_review,
                AVG(duration_ms) FILTER (WHERE finished_at IS NOT NULL) AS avg_duration_ms
           FROM cowork_runs
          WHERE schedule_id = $1`,
        [scheduleId],
    );
    const avg = r?.avg_duration_ms;
    return {
        total: r?.total || 0,
        success: r?.success || 0,
        failed: r?.failed || 0,
        // A run that finished and asked a person to decide: neither a success nor a failure.
        needsReview: r?.needs_review || 0,
        // null stays null: "no attempt completed yet" is something other than
        // "0 ms on average".
        avgDurationMs: (avg === null || avg === undefined) ? null : Math.round(Number(avg)),
    };
}

/**
 * @param {string} scheduleId
 */
async function getRunCount(scheduleId) {
    await initDB();
    const r = await getOne(
        'SELECT COUNT(*)::int AS count FROM cowork_runs WHERE schedule_id = $1',
        [scheduleId],
    );
    return r?.count || 0;
}

/**
 * Retention: delete closed history rows older than the cutoff, one bounded
 * batch at a time — the same subselect-LIMIT shape as
 * automationStore.deleteRunsOlderThan (§WS3.1), which is the repo's canonical
 * run-history reaper.
 *
 * "Closed" is belt-and-braces here: `finished_at IS NOT NULL` is the marker
 * both writers stamp (./coworkRunClose.mts and reapStaleRuns), and 'running' is this
 * table's only open status — together they guarantee an in-flight attempt is
 * never touched, however old its started_at is. That makes the sweep a pure
 * delete-by-age: strictly older-than-cutoff, so running it twice (or from two
 * replicas at once) deletes nothing new — idempotent without an advisory lock.
 *
 * Returns the number of rows deleted so the caller can loop until a batch
 * comes back short (see coworkRunner.pruneOldRuns).
 * @param {string} cutoffIso
 */
async function deleteRunsOlderThan(cutoffIso, { limit = 5000 } = {}) {
    await initDB();
    const { rowCount } = await run(
        `DELETE FROM cowork_runs
          WHERE id IN (
              SELECT id FROM cowork_runs
               WHERE status <> 'running'
                 AND finished_at IS NOT NULL
                 AND finished_at < $1
               ORDER BY finished_at ASC
               LIMIT $2
          )`,
        [cutoffIso, limit],
    );
    return rowCount || 0;
}

// ── Runner surface (mirrors aiTaskStore) ────────────────

async function getDueSchedules() {
    await initDB();
    const rows = await getAll(
        `SELECT * FROM cowork_schedules
         WHERE next_run_at <= NOW()
           AND trigger_kind = 'schedule' AND is_active = TRUE AND last_status != 'running'
           AND NOT (${HELD_ONE_OFF})
         ORDER BY next_run_at ASC
         LIMIT 20`,
    );
    return rows.map(rowToSchedule);
}

/**
 * `producedOutput` is optional and overrides the inference from `result` —
 * meant for a caller that knows for certain. The runner does not pass it along today;
 * that extra parameter therefore remains purely additive (the shared
 * runner surface with aiTaskStore calls markCompleted(id, result)).
 *
 * An agent run also hands its row (`runId`), what it did (`activity`), its
 * conversation, its run context and, when it asked for one, its `review`: the
 * row then closes as 'needs_review' instead of 'success'. The schedule itself
 * reads 'success' either way: the run finished, and the open reviews are counted
 * on their own (getOpenReviewCounts).
 *
 * Answers false, and writes nothing, when the run it names was closed before (./coworkRunClose.mts).
 * @param id
 * @param result
 * @param {{ producedOutput?: boolean } & import('./coworkRunClose.mts').RunClose} [opts]
 */
async function markCompleted(id, result, { producedOutput, ...close } = {}) {
    await initDB();
    // Finished without doing its work (core/cowork/runOutcome.mts): 'incomplete', counted with what went wrong.
    const incomplete = close.outcome?.kind === 'incomplete' && !close.waiting;
    const status = close.waiting ? 'waiting' : incomplete ? 'incomplete' : close.review?.reason ? 'needs_review' : 'success';
    return runClose.closeRun(id, { lastStatus: incomplete ? 'incomplete' : 'success', lastResult: result }, { status, result, producedOutput, ...close });
}

/**
 * @param id
 * @param error
 * @param {import('./coworkRunClose.mts').RunClose} [close] the run's row and what it did before it failed (a review request is dropped: it failed)
 */
async function markError(id, error, close = {}) {
    await initDB();
    const msg = typeof error === 'string' ? error : error?.message || 'Unknown error';
    // Same convention as aiTaskStore: an expired integration is its own status
    // so the UI can offer "reconnect" instead of a generic failure.
    const status = msg.startsWith('needs_reauth') ? 'needs_reauth' : NEUTRAL_ENDS.has(close.outcome?.kind ?? '') ? STOPPED_STATUS : 'error';
    // A failed run has by definition produced nothing — no inference,
    // no doubt: false.
    return runClose.closeRun(id, { lastStatus: status, lastResult: msg }, { ...close, review: null, status, error: msg, producedOutput: false });
}

module.exports = {
    createSchedule,
    getCreationId,
    getSchedule,
    getSchedules,
    updateSchedule,
    deleteSchedule,
    getScheduleCount,
    deleteUserSchedules,
    resumeNeedsReauthForUser,
    setMailTriggerSync,
    listRuns,
    getRunCount,
    getRunStats,
    getOpenRunStart,
    getOpenRunStarts,
    deriveProducedOutput,
    ...coworkRunLive, // beat, requestStop, releaseSilent, reapStaleRuns
    deleteRunsOlderThan,
    getDueSchedules,
    // The review queue and the runs waiting for their owner (./coworkReviews.mts).
    ...coworkReviews,
    // The drafts mail runs left (./coworkMailDrafts.mts).
    ...coworkMailDrafts,
    // Plans (./coworkPlans.mts): attach, detach, approve, the approved plan, and the plan a run followed.
    ...coworkPlans,
    ...coworkJourneys,
    ...require('./coworkRunCosts.mts').makeCoworkRunCosts({ ready: () => initDB() }), // what runs cost in AI
    // Runner surface — names match aiTaskStore so executeTask can take either.
    markRunning,
    releaseRun,
    markCompleted,
    markError,
    ...coworkClock, // advanceSchedule, finishOneOff, moveToNextMoment
    updateTask: updateSchedule,
    // Awaitbare init-ingang voor migrateDb (memoised — zelfde promise als de load-time init).
    initDB,
};
