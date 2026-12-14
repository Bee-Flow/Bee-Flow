// @typecheck
/**
 * runs.js — automationStore aggregate (§WS5, extracted verbatim).
 */

const crypto = require('crypto');
const { runStartId } = require('../../automation/runStartId.mts');
const { HttpError } = require('../../core/http/errors');
const { initDB, run, getOne, getAll, pool } = require('./core');
const { rowToRun, fromJsonb } = require('./rowMappers');
const { buildRunUpdate } = require('./runUpdate');
const { projectOrgRun } = require('./orgRunRow');
const { JOURNEY_LATERAL, JOURNEY_HEAD_ONLY, ORG_SCOPE_JOIN, buildRunFilterWhere } = require('./runsFilter');
const { RUN_FACET_AUTOMATIONS_CAP, getRunFacetsForUser, getRunFacetsForAutomation, getRunFacetsForOrg, getRunCountForUserSince, getRecentRunStatusesForUser, getRunCountsForProjects } = require('./runsStats');
const { getRunAncestry, recordRunStep, recordRunStepWith, getRunSteps, getRunsInChain, getRunStepsForChain, getLatestRunInChain, getRunStepsForRuns } = require('./runsSteps');
const { PERSON_FACING_SQL } = require('./personFacing.mts');
const { encodeRunCursor, decodeRunCursor } = require('./runCursor.mts');

// ── Runs ───────────────────────────────────────────────

/**
 * `rootRunId` names the JOURNEY this run belongs to (see the
 * automation-run-root-2026-08 migration). Omit it and the run is its own root,
 * which is right for every fresh trigger and for a retry. Only a run that
 * CONTINUES a paused one passes its parent's root, and that is what collapses a
 * multi-page form's child runs into a single row in the history.
 */
async function createRun(args) {
    await initDB();
    if (args.handoff || args.formLease) return require('./runHandoff').startGuardedRun(args, createRunWith);
    return getRun(await createRunWith(run, args));
}

/**
 * The INSERT of createRun through the given `run(sql, params)`, returning the
 * new id (a store test drives it against an in-process Postgres).
 * @param {(sql: string, params: unknown[]) => Promise<unknown>} runSql
 * @param {CreateRunArgs} args
 */
async function createRunWith(runSql, { automationId, version, userId, triggerKind, triggerPayload = null, mode = 'live', parentRunId = null, rootRunId = null, rootStepId = null, isTest = false, startedByUserId = null, callerAgentId = null, callerConversationId = null, connectionsMode = null, runProfile = null, startRequestId = null }) {
    const id = startRequestId && startedByUserId
        ? runStartId(automationId, startedByUserId, startRequestId)
        : crypto.randomUUID();
    // `rootStepId` — the trigger node this run entered through (NULL = the
    // primary trigger). Persisted so a resume after a pause re-enters the SAME
    // entry point; see automation-multi-trigger-2026-09.
    // `isTest` / `startedByUserId` / `callerAgent*` — handoff 5
    // (automation-handoff5-2026-09): a Test-button run of the working copy,
    // who pressed the button, and which agent conversation started the run.
    // `runProfile` — the run's profile (core/automationModel/runProfile.mts),
    // decided once when the run starts; a resume reads it back (profileOfRun).
    await runSql(
        `INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, trigger_payload, mode, status, started_at, parent_run_id, root_run_id, root_step_id,
                                      is_test, started_by_user_id, caller_agent_id, caller_conversation_id, connections_mode, run_profile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',NOW(),$8,COALESCE($9,$1),$10,$11,$12,$13,$14,$15,$16)`,
        [id, automationId, version, userId, triggerKind, triggerPayload ? JSON.stringify(triggerPayload) : null, mode, parentRunId, rootRunId, rootStepId || null,
            !!isTest, startedByUserId || null, callerAgentId || null, callerConversationId || null,
            connectionsMode === 'caller' ? 'caller' : null,
            runProfile && typeof runProfile === 'object' ? JSON.stringify(runProfile) : null],
    ).catch(error => {
        if (startRequestId && error?.code === '23505') {
            throw new HttpError(409, 'run_start_exists', 'This start has already been recorded. Follow the existing run.');
        }
        throw error;
    });
    return id;
}

/**
 * Mark a run as cancel-requested. The runner reads this flag between steps
 * and short-circuits with status='cancelled'. Returns the updated row, or
 * null if no row matched.
 */
async function requestCancelRun(runId) {
    await initDB();
    const { rows } = await pool.query(
        `UPDATE automation_runs
            SET cancel_requested = TRUE
          WHERE id = $1
            AND status IN ('queued', 'running')
          RETURNING *`,
        [runId],
    );
    return rowToRun(rows[0]);
}

async function getRun(id) {
    await initDB();
    const r = await getOne('SELECT * FROM automation_runs WHERE id = $1', [id]);
    return rowToRun(r);
}

async function getRunsForAutomation(automationId, { limit = 50 } = {}) {
    await initDB();
    const rows = await getAll(
        'SELECT * FROM automation_runs WHERE automation_id = $1 ORDER BY started_at DESC NULLS LAST LIMIT $2',
        [automationId, limit],
    );
    return rows.map(rowToRun);
}

/**
 * The last finished whole-workflow test. Match readiness.isTestRun, use a
 * journey's final status and never fetch trigger payloads or result data.
 * A busy workflow can have thousands of scheduled runs since its last test.
 * @param {string} automationId
 * @param {readonly string[]} unfinished
 */
async function getLastTestForAutomation(automationId, unfinished) {
    await initDB();
    const row = await getOne(
        `SELECT r.id, r.version, r.started_at, r.is_test, r.mode, j.status, j.finished_at
           FROM automation_runs r ${JOURNEY_LATERAL}
          WHERE r.automation_id = $1 AND ${JOURNEY_HEAD_ONLY}
            AND (r.is_test OR r.mode = 'dry_run')
            AND r.trigger_kind IS DISTINCT FROM 'manual_step'
            AND (r.run_profile->>'origin') IS DISTINCT FROM 'builder_step'
            AND (r.run_profile->>'stopAfterStepId') IS NULL
            AND j.status <> ALL($2::text[])
          ORDER BY r.started_at DESC NULLS LAST, r.id DESC
          LIMIT 1`,
        [automationId, unfinished],
    );
    if (!row) return null;
    return {
        id: row.id, version: row.version, status: row.status, isTest: row.is_test, mode: row.mode,
        startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
        finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    };
}

// Map a run row (joined to its automation) to the FE shape used by the
// executions table: the base run + the automation's title/kind/icon/trigger so
// the table can show a Name column and badge Steps vs Automations.
/**
 * @param {any} r  automation_runs row joined to its automation
 * @returns {Record<string, any>}  the run shape plus automation fields and, for a journey, journeyRunId
 */
function rowToRunWithAutomation(r) {
    const base = {
        ...rowToRun(r),
        automationTitle: r.automation_title || null,
        automationKind: r.automation_kind || 'automation',
        automationIcon: r.automation_icon || null,
        automationTriggerType: r.automation_trigger_type || null,
        automationCoworkOwned: !!r.automation_cowork_owned, // a Cowork item's steps: the organisation's log labels the run
        rootTriggerLabel: r.root_trigger_label || null,
    };
    // A journey's head row is finished the moment it hands off to the run that
    // continues it, so reporting the head's own status would tell a visitor's
    // half-answered form "Finished — Resumed from the form — see child run …".
    // The outcome shown is the newest leg's; `journeyRunId` is the leg that
    // Stop/Approve must actually act on, which is not the row's own id.
    if (!r.journey_run_id) return base;
    return {
        ...base,
        journeyRunId: r.journey_run_id,
        status: r.journey_status || base.status,
        awaitingStepId: r.journey_awaiting_step_id ?? null,
        awaitingStepExpiresAt: r.journey_awaiting_step_expires_at ? new Date(r.journey_awaiting_step_expires_at).toISOString() : null,
        cancelRequested: !!r.journey_cancel_requested,
        finishedAt: r.journey_finished_at ? new Date(r.journey_finished_at).toISOString() : null,
        durationMs: r.journey_duration_ms != null ? Number(r.journey_duration_ms) : null,
        summary: r.journey_summary ?? null,
        error: r.journey_error ?? null,
        errorClass: r.journey_error_class ?? null,
        handledErrorCount: r.journey_handled_error_count ?? 0,
        // Handoff 5: the sentence belongs to the leg that ran last, too.
        outcome: r.journey_outcome_json !== undefined ? (fromJsonb(r.journey_outcome_json) ?? null) : base.outcome,
    };
}

/** The org-scoped row: an explicit allow-list, see orgRunRow.js. @param {string | null} [viewerUserId] */
function rowToOrgRunRow(r, viewerUserId = null) {
    return projectOrgRun(rowToRunWithAutomation(r), viewerUserId);
}

/**
 * Keyset list of journey heads. Organisation and personal history have
 * different projections (rowToOrgRunRow and rowToRunWithAutomation).
 * @param {{ user?: { userId?: string | null }, org?: { orgId?: string | null }, automation?: { automationId?: string | null } }} scope  buildRunFilterWhere's scope
 * @param {any} [filters]
 * @param {(row: any) => any} [project]
 */
async function listRunsScoped(scope, filters = {}, project = rowToRunWithAutomation) {
    await initDB();
    const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 50, 1), 100);
    const where = buildRunFilterWhere(scope, filters, 1);
    const params = [...where.params];
    let clause = where.clause;
    let idx = where.nextIdx;

    // Keyset: rows strictly older than the cursor in (started_at DESC, id DESC).
    const cur = decodeRunCursor(filters.cursor);
    if (cur && cur.startedAt === null) {
        clause += ` AND r.started_at IS NULL AND r.id < $${idx}`;
        params.push(cur.id);
        idx++;
    } else if (cur) {
        // A tuple comparison alone never reaches rows without a timestamp.
        clause += ` AND ((r.started_at, r.id) < ($${idx}, $${idx + 1}) OR r.started_at IS NULL)`;
        params.push(cur.startedAt, cur.id);
        idx += 2;
    }

    const rows = await getAll(
        `SELECT r.*, (a.user_id = r.user_id) AS still_owned, a.title AS automation_title, a.kind AS automation_kind,
                a.icon AS automation_icon, a.trigger_type AS automation_trigger_type, (a.cowork_schedule_id IS NOT NULL) AS automation_cowork_owned,
                -- The ADDITIONAL trigger a multi-trigger run entered through, by
                -- its node label (falling back to its event or kind). NULL for
                -- primary-trigger runs and legacy rows; read off the CURRENT
                -- definition — a renamed trigger reads by its new name, a
                -- removed one shows nothing rather than a stale label.
                (SELECT COALESCE(NULLIF(t->>'label', ''), t->'appEvent'->>'event', t->>'kind')
                   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.definition_json->'triggers') = 'array'
                                                  THEN a.definition_json->'triggers' ELSE '[]'::jsonb END) t
                  WHERE r.root_step_id IS NOT NULL AND t->>'id' = r.root_step_id
                  LIMIT 1) AS root_trigger_label,
                -- Full-µs-precision ISO string for the keyset cursor (r.* is
                -- parsed to a ms-precision JS Date by node-postgres).
                to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at_cursor,
                -- The journey's outcome, which is the LAST leg's, not the head's.
                j.id AS journey_run_id, j.status AS journey_status,
                j.finished_at AS journey_finished_at, j.summary AS journey_summary,
                j.awaiting_step_id AS journey_awaiting_step_id, j.awaiting_step_expires_at AS journey_awaiting_step_expires_at,
                j.cancel_requested AS journey_cancel_requested,
                j.error AS journey_error, j.error_class AS journey_error_class,
                j.handled_error_count AS journey_handled_error_count,
                j.outcome_json AS journey_outcome_json,
                -- A single run has its own measured duration, like GET /runs/:id.
                -- For a journey include all legs and waits, at JS Date precision.
                CASE WHEN j.id = r.id THEN r.duration_ms
                     WHEN j.finished_at IS NULL OR r.started_at IS NULL THEN NULL
                     ELSE GREATEST(0, EXTRACT(EPOCH FROM (date_trunc('milliseconds', j.finished_at)
                          - date_trunc('milliseconds', r.started_at))) * 1000)
                END AS journey_duration_ms
           FROM automation_runs r
           JOIN automations a ON a.id = r.automation_id${where.joinUsers ? ORG_SCOPE_JOIN : ''}${JOURNEY_LATERAL}
          WHERE ${clause}
          ORDER BY r.started_at DESC NULLS LAST, r.id DESC
          LIMIT $${idx}`,
        [...params, limit + 1],
    );

    let nextCursor = null;
    if (rows.length > limit) {
        const last = rows[limit - 1];
        rows.length = limit; // drop the probe row
        nextCursor = encodeRunCursor(last);
    }
    return { runs: rows.map(project), nextCursor };
}

/** The unchanged user-scoped list — every pre-existing caller's entry point. */
async function listRunsForUser(userId, filters = {}) {
    // Here, and only here, r.user_id is the authenticated list owner. The
    // existing join proves ownership without reloading each definition.
    // A transfer needs the current share decision, even for a historic run.
    return listRunsScoped({ user: { userId } }, filters, (row) => {
        const run = rowToRunWithAutomation(row);
        if (row.still_owned === true) run.canStart = true;
        return run;
    });
}

/**
 * The ORGANISATION-wide list (Track H2). Same query, same journey folding,
 * same narrowing filters — a DIFFERENT projection, and that is the point.
 *
 * `viewerUserId` is only used to stamp `mine` per row; it never widens or
 * narrows the result. Pass the caller so the UI can tell which rows it may
 * open (every per-run route — GET /runs/:id, retry, cancel — is still scoped
 * to the run's own owner and 403s for anybody else).
 */
async function listRunsForOrg(orgId, filters = {}, { viewerUserId = null } = {}) {
    return listRunsScoped({ org: { orgId } }, filters, (row) => rowToOrgRunRow(row, viewerUserId));
}

/**
 * One automation's runs (handoff 5 sharing): scoped by the automation, not by who
 * owned it at run time, so an automation handed to a new owner keeps its history.
 * Only for a caller whose role on the automation was checked; pass
 * `filters.startedByUserId` for a run-only caller.
 */
async function listRunsForAutomation(automationId, filters = {}) {
    return listRunsScoped({ automation: { automationId } }, filters);
}

/**
 * Cross-automation recent runs for one user (back-compat wrapper around
 * listRunsForUser — keep the old { runs:[...] }-shape callers working).
 */
async function getRecentRunsForUser(userId, { limit = 50 } = {}) {
    const { runs } = await listRunsForUser(userId, { limit });
    return runs;
}

/**
 * Stamp last_heartbeat_at so the stuck-run reaper sees the run as alive and the
 * SSE heartbeat has a persisted counterpart. Best-effort; never throws.
 */
async function touchRunHeartbeat(runId) {
    if (!runId) return false;
    try {
        await initDB();
        const { rowCount } = await run(
            `UPDATE automation_runs SET last_heartbeat_at = NOW()
              WHERE id = $1 AND status = 'running'`,
            [runId],
        );
        return rowCount > 0;
    } catch (_) { return false; }
}

/**
 * Current activity in the caller's library. A shared automation contributes
 * only the caller's own runs, while a direct or group share still exists.
 * @param {string} userId
 * @param {{orgId?: string | null, groupIds?: string[]}} [audience]
 */
async function getActiveRunsForUser(userId, { orgId = null, groupIds = [] } = {}) {
    await initDB();
    const rows = await getAll(
        `SELECT r.id, r.automation_id, r.status, r.started_at, r.trigger_kind
           FROM automation_runs r
           JOIN automations a ON a.id = r.automation_id AND a.user_id = r.user_id
           LEFT JOIN users o ON o.id = a.user_id AND a.organization_id IS NULL
          WHERE (r.user_id = $1 OR (r.started_by_user_id = $1
                AND COALESCE(a.organization_id, o."organizationId") = $2
                AND EXISTS (
                    SELECT 1 FROM automation_shares s
                     WHERE s.automation_id = r.automation_id AND s.role IN ('run', 'view', 'edit')
                       AND ((s.principal_type = 'user' AND s.principal_id = $1)
                         OR (s.principal_type = 'group' AND s.principal_id = ANY($3::text[])))
                )))
            AND r.status IN ('queued', 'running', 'awaiting_approval', 'awaiting_form')
            AND a.deleted_at IS NULL AND ${PERSON_FACING_SQL}
          ORDER BY r.started_at DESC NULLS LAST`,
        [userId, orgId, groupIds],
    );
    return rows.map(r => ({
        runId: r.id,
        automationId: r.automation_id,
        status: r.status,
        startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
        triggerKind: r.trigger_kind || null,
    }));
}

async function updateRun(id, updates, expected = {}) {
    await initDB();
    const built = buildRunUpdate(id, updates, expected);
    if (!built) return false;
    const { rowCount } = await run(built.sql, built.params);
    return rowCount > 0;
}

/**
 * Read the run-scoped PII token vault (`{ '[person_1]': 'Jan de Vries', … }`).
 *
 * Deliberately NOT part of rowToRun(): run rows go straight to the client and
 * this map holds real personal data. Only the runner reads it — to reseed the
 * vault when a run resumes from an approval pause, is retried, or is replayed
 * partially in another process, so placeholders minted by the first process
 * still resolve.
 */
async function getRunTokenMap(runId) {
    await initDB();
    if (!runId) return null;
    const r = await getOne('SELECT pii_token_map FROM automation_runs WHERE id = $1', [runId]);
    const m = r ? fromJsonb(r.pii_token_map) : null;
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : null;
}

/**
 * Write-through of the token vault. Called fire-and-forget after any step that
 * minted tokens, and awaited at the two hand-off points (approval pause, run
 * finish) — after those the run may continue in a different process.
 */
async function saveRunTokenMap(runId, tokenMap) {
    await initDB();
    if (!runId) return false;
    const payload = (tokenMap && Object.keys(tokenMap).length) ? JSON.stringify(tokenMap) : null;
    const { rowCount } = await run('UPDATE automation_runs SET pii_token_map = $1 WHERE id = $2', [payload, runId]);
    return rowCount > 0;
}

module.exports = { getRunAncestry, getLastTestForAutomation, createRun, createRunWith, getRun, getRunsForAutomation, getRecentRunsForUser, listRunsForUser, listRunsForOrg, listRunsForAutomation, getRunFacetsForUser, getRunFacetsForOrg, getRunFacetsForAutomation, getRunCountForUserSince, getRecentRunStatusesForUser, getRunCountsForProjects, touchRunHeartbeat, getActiveRunsForUser, updateRun, requestCancelRun, recordRunStep, recordRunStepWith, getRunSteps, getRunStepsForRuns, getRunsInChain, getRunStepsForChain, getLatestRunInChain, getRunTokenMap, saveRunTokenMap, encodeRunCursor, decodeRunCursor, buildRunFilterWhere, rowToOrgRunRow, RUN_FACET_AUTOMATIONS_CAP };

/**
 * @typedef {{ automationId: string, version?: number | null, userId: string, triggerKind: string, triggerPayload?: unknown,
 *   mode?: string, parentRunId?: string | null, rootRunId?: string | null, rootStepId?: string | null, isTest?: boolean,
 *   startRequestId?: string | null, startedByUserId?: string | null, callerAgentId?: string | null, callerConversationId?: string | null,
 *   formLease?: import('./queuedForm.mts').FormLease | null,
 *   handoff?: import('./runHandoff').Handoff | null, connectionsMode?: string | null, runProfile?: Record<string, unknown> | null }} CreateRunArgs
 * @typedef {{ user?: { userId: string }, org?: { orgId: string }, automation?: { automationId: string } }} RunScope
 * @typedef {{ status?: string | string[], triggerKind?: string | string[], mode?: string | string[],
 * automationId?: string, kind?: string, sinceTs?: string | null, untilTs?: string | null,
 * startedByUserId?: string, startedBy?: string, tests?: string, q?: string,
 * viewerUserId?: string | null, limit?: number | string, cursor?: string | null }} RunFilters
 * @typedef {{ automationId: string, title: string | null, kind: string, total: number,
 * status: Record<string, number>, lastRunAt: string | null, lastErrorAt: string | null,
 * lastErrorClass: string | null }} AutomationRollup
 */
