// @typecheck
/**
 * approvals.js — durable approval decision records.
 *
 * A unique index allows one pending approval per (run, step).
 * The runner commits the pause, routing snapshot and initial audit together.
 * Legacy backfills and runless sources can still insert a standalone row.
 * withApprovalBallot locks that row until votes and the decision are durable.
 */

const crypto = require('crypto');
const { run, getOne, getAll, withTransaction } = require('./core');
const { buildRunUpdate } = require('./runUpdate');
const { fromJsonb, rowToRun } = require('./rowMappers');
const { makePauseRowStore } = require('./pauseRowStore.mts');
const { buildUpdate } = require('../lib/sqlBuilder');
// Node strips the types of a .mts file on load, and require() takes an ES module.
const { sandboxFields, sandboxParams, makeApprovalSweeps } = require('./approvalSandbox.mts');

const { APPROVAL_STATUSES, buildApprovalWhere, encodeApprovalCursor, decodeApprovalCursor } = require('./approvalFilters.mts');

function rowToApproval(r) {
    if (!r) return null;
    return {
        id: r.id,
        organizationId: r.organization_id ?? null,
        // Which Solution this decision was made inside. Frozen at INSERT and
        // never cleared, so it still reads after the project (or the
        // automation) is gone — see approvals-project-id-2026-09.
        projectId: r.project_id ?? null,
        projectTitle: r.project_title || '',
        automationId: r.automation_id ?? null,
        automationTitle: r.automation_title || '',
        runId: r.run_id ?? null,
        rootRunId: r.root_run_id ?? null,
        stepId: r.step_id ?? null,
        // Where the row came from. 'run' — a paused automation, approve
        // resumes it. 'app' — an App Studio request_approval action; there is
        // no run, the decision IS the outcome (on_decided + trigger event).
        // 'deployment' — a Solution's PRD deployment gate; no run either, the
        // decision moves the deployment (solutionStageStore).
        source: r.source || 'run',
        deploymentId: r.deployment_id ?? null,
        requestedBy: r.requested_by ?? null,
        studioAppId: r.studio_app_id ?? null,
        actionId: r.action_id ?? null,
        context: fromJsonb(r.context),
        onDecided: fromJsonb(r.on_decided),
        remindAt: r.remind_at ?? null,
        reminderSentAt: r.reminder_sent_at ?? null,
        escalateAt: r.escalate_at ?? null,
        escalatedAt: r.escalated_at ?? null,
        escalateToUserId: r.escalate_to_user_id ?? null,
        escalateToGroupId: r.escalate_to_group_id ?? null,
        ownerId: r.owner_id,
        assigneeUserId: r.assignee_user_id ?? null,
        assigneeGroupId: r.assignee_group_id ?? null,
        // Panel columns (NULL everywhere = the single-assignee behaviour).
        approvers: fromJsonb(r.approvers),
        approvalRule: r.approval_rule ?? null,
        quorumCount: r.quorum_count ?? null,
        // The stage CHAIN (ordered, 1..5). The five columns above are the
        // panel-era mirrors kept write-through for un-migrated readers.
        stages: fromJsonb(r.approval_stages),
        stageParticipants: fromJsonb(r.stage_participants),
        stageEnteredAt: r.stage_entered_at ?? null,
        stage: r.stage ?? null,
        finalApproverUserId: r.final_approver_user_id ?? null,
        finalApproverGroupId: r.final_approver_group_id ?? null,
        status: r.status,
        prompt: r.prompt || '',
        detailsMd: r.details_md ?? null,
        fields: fromJsonb(r.fields),
        attachments: fromJsonb(r.attachments),
        answers: fromJsonb(r.answers),
        decidedBy: r.decided_by ?? null,
        decidedByName: r.decided_by_name ?? null,
        decisionReason: r.decision_reason ?? null,
        decidedAt: r.decided_at ?? null,
        expiresAt: r.expires_at ?? null,
        // The sandbox seat of a test or dry run (approvalSandbox.mts).
        ...sandboxFields(r),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
    };
}

function newApprovalId() {
    return 'apr_' + crypto.randomBytes(18).toString('hex');
}

/**
 * Insert the pending row for a paused step. ON CONFLICT on the pending-unique
 * index makes this idempotent against the backfill racing the pause path; the
 * winner's row is returned either way.
 */
async function createApproval({
    organizationId = null, automationId = null, automationTitle = '',
    projectId = null, projectTitle = '',
    runId = null, rootRunId = null, stepId = null, ownerId,
    assigneeUserId = null, assigneeGroupId = null,
    prompt = '', detailsMd = null, fields = null, attachments = null,
    expiresAt = null,
    // v2 — source-agnostic extras. Run-sourced callers omit all of these.
    source = 'run', requestedBy = null, studioAppId = null, actionId = null,
    context = null, onDecided = null, remindAt = null, escalateAt = null,
    escalateToUserId = null, escalateToGroupId = null,
    // Panel — approvers implies stage 'panel'; NULLs everywhere = legacy.
    approvers = null, approvalRule = null, quorumCount = null,
    finalApproverUserId = null, finalApproverGroupId = null,
    // The stage chain. When present it is the authority; the five panel-era
    // arguments above are derived from it by the caller and written through
    // as legacy mirrors.
    stages = null, stageParticipants = null, stageKey = null,
    // source='deployment': the solution_deployments row this gate guards.
    deploymentId = null,
    // The sandbox seat of a test or dry run (approvalSandbox.mts).
    isTest = false, sandboxUserId = null, configuredRouting = null,
}, pause = null) {
    const id = newApprovalId();
    const hasStages = Array.isArray(stages) && stages.length > 0;
    const hasPanel = hasStages || (Array.isArray(approvers) && approvers.length > 0);
    const sql = `INSERT INTO automation_approvals
            (id, organization_id, automation_id, automation_title, project_id, project_title,
             run_id, root_run_id, step_id,
             owner_id, assignee_user_id, assignee_group_id, status, prompt, details_md,
             fields, attachments, expires_at,
             source, requested_by, studio_app_id, action_id, context, on_decided, remind_at, escalate_at,
             escalate_to_user_id, escalate_to_group_id,
             approvers, approval_rule, quorum_count, stage, final_approver_user_id, final_approver_group_id,
             approval_stages, stage_participants, stage_entered_at, deployment_id,
             is_test, sandbox_user_id, configured_routing)
         VALUES ($1,$2,$3,$4,$34,$35,$5,$6,$7,$8,$9,$10,'pending',$11,$12,$13,$14,$15,
                 $16,$17,$18,$19,$20,$21,$22,$23,$24,$25,
                 $26,$27,$28,$29,$30,$31,
                 $32,$33, CASE WHEN $32::jsonb IS NULL THEN NULL ELSE NOW() END, $36,
                 $37,$38,$39)
         ON CONFLICT (run_id, step_id) WHERE status = 'pending' DO NOTHING`;
    const params = [id, organizationId, automationId, automationTitle, runId, rootRunId, stepId,
         ownerId, assigneeUserId, assigneeGroupId, prompt, detailsMd,
         fields ? JSON.stringify(fields) : null,
         attachments ? JSON.stringify(attachments) : null,
         expiresAt,
         source, requestedBy, studioAppId, actionId,
         context ? JSON.stringify(context) : null,
         onDecided ? JSON.stringify(onDecided) : null,
         remindAt, escalateAt, escalateToUserId, escalateToGroupId,
         hasPanel && Array.isArray(approvers) && approvers.length ? JSON.stringify(approvers) : null,
         hasPanel ? (approvalRule || 'all') : null,
         hasPanel ? quorumCount : null,
         // The row's CURRENT stage key: the chain's first stage when there is
         // a chain, else the panel-era literal.
         hasStages ? (stageKey || null) : (hasPanel ? 'panel' : null),
         finalApproverUserId, finalApproverGroupId,
         hasStages ? JSON.stringify(stages) : null,
         hasStages && stageParticipants ? JSON.stringify(stageParticipants) : null,
         projectId, projectTitle,
         deploymentId, ...sandboxParams({ isTest, sandboxUserId, configuredRouting })];
    if (pause) {
        if (!runId || !stepId || pause.status !== 'awaiting_approval' || pause.awaitingStepId !== stepId) {
            throw new Error('Approval does not match the waiting step.');
        }
        const update = buildRunUpdate(runId, pause, { status: 'running', notCancelled: true });
        if (!update) throw new Error('Missing approval pause.');
        return withTransaction(async client => {
            const changed = await client.query(update.sql, update.params);
            if (!changed.rowCount) return null;
            const { rows } = await client.query(sql + ' RETURNING *', params);
            if (!rows[0]) throw new Error('A pending approval already exists.');
            await appendApprovalAudit({ approvalId: id, runId, stepId, decision: 'requested', source: isTest ? 'test' : 'runner' },
                (statement, values) => client.query(statement, values));
            return rowToApproval(rows[0]);
        });
    }
    await run(sql, params);
    // On conflict the insert wrote nothing — hand back whichever row won.
    // App-sourced rows (run_id NULL) can never conflict: NULLs are distinct
    // in the pending-unique index, so the insert always lands.
    if (!runId) return getApproval(id);
    return (await getApprovalForRunStep(runId, stepId, { pendingOnly: true })) || getApproval(id);
}

async function getApproval(id) {
    const r = await getOne(`SELECT * FROM automation_approvals WHERE id = $1`, [id]);
    return rowToApproval(r);
}

async function getApprovalForRunStep(runId, stepId, { pendingOnly = false } = {}) {
    const r = await getOne(
        `SELECT * FROM automation_approvals
          WHERE run_id = $1 AND step_id = $2 ${pendingOnly ? `AND status = 'pending'` : ''}
          ORDER BY created_at DESC LIMIT 1`,
        [runId, stepId],
    );
    return rowToApproval(r);
}

async function listApprovals({ viewer = null, org = null, status = [], cursor = null, limit = 50,
    appId = null, automationId = null, projectId = null, q = null } = {}) {
    const lim = Math.max(1, Math.min(100, Number(limit) || 50));
    const params = [];
    const where = buildApprovalWhere({ viewer, org, status, appId, automationId, projectId, q,
        cursor: cursor ? decodeApprovalCursor(cursor) : null }, params);
    params.push(lim + 1);
    const rows = await getAll(
        `SELECT * FROM automation_approvals WHERE ${where}
          ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
        params,
    );
    const page = rows.slice(0, lim).map(rowToApproval);
    const nextCursor = rows.length > lim ? encodeApprovalCursor(page[page.length - 1]) : null;
    return { approvals: page, nextCursor };
}

async function getApprovalFacets({ viewer = null, org = null, appId = null } = {}) {
    const params = [];
    const where = buildApprovalWhere({ viewer, org, appId }, params);
    const rows = await getAll(
        `SELECT status, COUNT(*)::int AS n FROM automation_approvals WHERE ${where} GROUP BY status`,
        params,
    );
    const status = {};
    for (const r of rows) status[r.status] = r.n;
    return { status };
}

// ── Panel votes ──────────────────────────────────────────────────────────

function rowToVote(r) {
    if (!r) return null;
    return {
        id: r.id, approvalId: r.approval_id, stage: r.stage,
        seatIndex: r.seat_index ?? null, voterId: r.voter_id,
        voterName: r.voter_name ?? null, decision: r.decision,
        reason: r.reason ?? null, answers: fromJsonb(r.answers),
        createdAt: r.created_at,
    };
}

/**
 * Serialize only the voters on this approval. A fresh SELECT after acquiring
 * the lock sees votes committed by the previous holder (READ COMMITTED).
 * No notifications, remote calls or run continuations while holding it.
 * A late vote cannot follow a stage change or revive a closed approval.
 */
async function withApprovalBallot(id, stage, cast) {
    return withTransaction(async client => {
        const one = async (sql, params) => (await client.query(sql, params)).rows[0] || null;
        const row = await one(
            `SELECT * FROM automation_approvals
              WHERE id = $1 AND status = 'pending' AND stage IS NOT DISTINCT FROM $2
                AND (expires_at IS NULL OR expires_at > clock_timestamp())
              FOR UPDATE`,
            [id, stage ?? null],
        );
        if (!row) return null;
        const { rows } = await client.query(VOTES_SQL, [id]);
        return cast({
            approval: rowToApproval(row),
            votes: rows.map(rowToVote),
            castApprovalVote: data => castApprovalVote({ ...data, approvalId: id }, one),
            advanceApprovalStage: options => advanceApprovalStage(id, options, one),
            decideApproval: options => decideApproval(id, options, one),
            appendApprovalAudit: event => appendApprovalAudit({ ...event, approvalId: id }, one),
        });
    });
}

/**
 * Record one vote. The two partial-unique indexes are the race guards: a
 * second vote for the same SEAT (two group members racing) or the same
 * PERSON returns null — the caller 409s, nothing double-counts. Evidence,
 * not verdict: the approval row's status is untouched here.
 */
async function castApprovalVote({ approvalId, stage = 'panel', seatIndex = null, voterId, voterName = null, decision, reason = null, answers = null }, one) {
    const r = await one(
        `INSERT INTO automation_approval_votes
            (id, approval_id, stage, seat_index, voter_id, voter_name, decision, reason, answers, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp())
         ON CONFLICT DO NOTHING
         RETURNING *`,
        ['vote_' + crypto.randomBytes(12).toString('hex'), approvalId, stage, seatIndex,
         voterId, voterName, decision, reason, answers ? JSON.stringify(answers) : null],
    );
    return rowToVote(r);
}

const VOTES_SQL = `SELECT * FROM automation_approval_votes WHERE approval_id = $1 ORDER BY created_at ASC, id ASC`;

async function getApprovalVotes(approvalId) {
    const rows = await getAll(VOTES_SQL, [approvalId]);
    return rows.map(rowToVote);
}

const STAGE_COLUMNS = {
    stage: 'stage',
    remindAt: 'remind_at',
    reminderSentAt: 'reminder_sent_at',
    approvers: 'approvers',
    approvalRule: 'approval_rule',
    quorumCount: 'quorum_count',
};

/**
 * Panel passed → final sign-off. Conditional on the FROM stage while still
 * pending, so of two votes that each complete the quorum exactly one
 * advances the stage (and sends the final approver exactly one bell).
 */
async function advanceApprovalStage(id, { from = 'panel', to = 'final', remindAt = undefined, mirror = null }, one) {
    // stage_entered_at restarts the per-stage clock: the people asked in
    // stage 3 get their full window from the moment stage 3 begins, not from
    // when the whole request was raised. `remindAt` is re-armed (and its
    // sent-marker cleared) so the next stage's own reminder can fire — a
    // reminder already spent on stage 1 must not silence stage 2.
    //
    // `mirror` re-points the panel-era columns (approvers / approval_rule /
    // quorum_count) at the stage that is NOW waiting. Those columns are what
    // every pre-stages reader still consults — who gets the request bell, who
    // hears that the approval expired — so leaving them frozen on stage 1
    // would keep telling stage 1's people about a decision that moved past
    // them three stages ago. The chain in approval_stages stays the
    // authority; this only keeps the shorthand honest.
    const updates = { stage: to };
    if (remindAt !== undefined) {
        updates.remindAt = remindAt;
        // Re-arming the clock and clearing its sent-marker are one act: a
        // reminder already spent on stage 1 must not silence stage 2.
        updates.reminderSentAt = null;
    }
    if (mirror) {
        updates.approvers = mirror.approvers ? JSON.stringify(mirror.approvers) : null;
        updates.approvalRule = mirror.rule || 'all';
        updates.quorumCount = Number.isFinite(mirror.quorum) ? mirror.quorum : null;
    }
    // `stage` is always mapped, so the builder never comes back empty here and
    // the two NOW() stamps always fire — exactly as when the SET was literal.
    const built = buildUpdate({
        table: 'automation_approvals',
        updates,
        columnMap: STAGE_COLUMNS,
        extraSet: ['stage_entered_at = NOW()', 'updated_at = NOW()'],
        where: [{ col: 'id', value: id }, { col: 'stage', value: from }, { col: 'status', value: 'pending' }],
        returning: '*',
    });
    const r = await one(built.sql, built.params);
    return rowToApproval(r);
}

/**
 * The single decision write. Conditional on status='pending', so of two
 * concurrent deciders exactly one gets the row back; the other gets null and
 * must 409, never resume.
 */
async function decideApproval(id, { status, decidedBy, decidedByName = null, reason = null, answers = null }, one = getOne) {
    if (!['approved', 'rejected', 'expired', 'cancelled'].includes(status)) {
        throw new Error(`decideApproval: invalid status "${status}"`);
    }
    const r = await one(
        `UPDATE automation_approvals
            SET status = $2, decided_by = $3, decided_by_name = $4, decision_reason = $5,
                answers = $6, decided_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND status = 'pending'
          RETURNING *`,
        [id, status, decidedBy || null, decidedByName, reason,
         answers ? JSON.stringify(answers) : null],
    );
    return rowToApproval(r);
}

/**
 * One durable withdrawal. Hold the run lock before the approval lock, in
 * the same order as createApproval. An inbox can close an orphaned request,
 * but the builder must never claim it stopped a run that already moved on.
 */
async function withdrawApproval(approval, decision, source, summary) {
    const { id, runId, stepId } = approval;
    return withTransaction(async client => {
        const one = async (sql, params) => (await client.query(sql, params)).rows[0] || null;
        const waiting = runId && await one(
            `SELECT id FROM automation_runs WHERE id = $1 AND status = 'awaiting_approval'
                AND awaiting_step_id = $2 FOR UPDATE`, [runId, stepId]);
        if (!waiting && source === 'builder') return null;
        const cancelled = await decideApproval(id, { ...decision, status: 'cancelled' }, one);
        if (!cancelled) return null;
        if (cancelled.runId !== (runId ?? null) || cancelled.stepId !== (stepId ?? null)) {
            throw new Error('The approval no longer belongs to this wait.');
        }
        await appendApprovalAudit({
            approvalId: id, runId, stepId, decidedBy: decision.decidedBy, decision: 'cancelled',
            comment: decision.comment, source,
        }, one);
        const closed = waiting && await makePauseRowStore(client).cancelWait(runId, stepId, 'awaiting_approval', summary);
        if (waiting && !closed) throw new Error('The waiting run changed during withdrawal.');
        return { cancelled, closedRun: rowToRun(closed) };
    });
}

/** Reaper: flip the pending rows for runs whose approval deadline passed. */
async function expireApprovalsForRuns(runIds) {
    if (!Array.isArray(runIds) || !runIds.length) return [];
    const rows = await getAll(
        `UPDATE automation_approvals
            SET status = 'expired', decided_at = NOW(), updated_at = NOW()
          WHERE run_id = ANY($1) AND status = 'pending'
          RETURNING *`,
        [runIds],
    );
    return rows.map(rowToApproval);
}

// Reaper: the reminder and escalation sweeps (never on a test approval).
const { markDueApprovalReminders, markDueApprovalEscalations } = makeApprovalSweeps(
    { query: async (sql, params) => ({ rows: await getAll(sql, params) }) }, rowToApproval);

/** Cheap guard for the per-app pending cap (public pages can request). */
async function countPendingApprovalsForApp(studioAppId) {
    const r = await getOne(
        `SELECT COUNT(*)::int AS n FROM automation_approvals
          WHERE studio_app_id = $1 AND status = 'pending'`,
        [studioAppId],
    );
    return r?.n || 0;
}

/**
 * Reaper: flip overdue RUN-LESS pending rows (source 'app' and 'deployment').
 * Run-sourced rows expire via the run reaper (expireApprovalsForRuns) — a
 * run-less approval has no run, so its deadline needs its own sweep.
 * `source <> 'run'` rather than a list, so a future run-less source is swept
 * too instead of silently never expiring. Conditional UPDATE = multi-pod safe.
 */
async function expireOverduePendingApprovals() {
    const rows = await getAll(
        `UPDATE automation_approvals
            SET status = 'expired', decided_at = NOW(), updated_at = NOW()
          WHERE status = 'pending' AND source <> 'run'
            AND expires_at IS NOT NULL AND expires_at <= NOW()
          RETURNING *`,
        [],
    );
    return rows.map(rowToApproval);
}

/**
 * Reconciliation: a pending RUN-sourced approval whose run is gone, or whose
 * run is no longer awaiting_approval (cancelled, definition changed, decided
 * through a path that predates this table), can never be decided — close it
 * as cancelled so it doesn't sit in "waiting" forever.
 *
 * source='run' is load-bearing: an APP-sourced approval has no run by
 * design (run_id NULL is its normal pending state), so it must never be
 * swept as an orphan — it closes only by decision, withdrawal or expiry.
 */
async function cancelOrphanedPendingApprovals() {
    const rows = await getAll(
        `UPDATE automation_approvals ap
            SET status = 'cancelled', decided_at = NOW(), updated_at = NOW(),
                decision_reason = COALESCE(ap.decision_reason, 'The run is no longer waiting for this approval.')
          WHERE ap.status = 'pending'
            AND ap.source = 'run'
            AND (ap.run_id IS NULL
                 OR NOT EXISTS (SELECT 1 FROM automation_runs r
                                 WHERE r.id = ap.run_id AND r.status = 'awaiting_approval'))
          RETURNING *`,
        [],
    );
    return rows.map((r) => /** @type {NonNullable<ReturnType<typeof rowToApproval>>} */ (rowToApproval(r))); // a selected row maps, never to null
}

/**
 * Append-only event log (requested/approved/rejected/expired/cancelled).
 * @param {{ approvalId: string, runId?: string | null, stepId?: string | null, decidedBy?: string | null, decision: string, comment?: string | null, source?: string | null }} event
 * @param {(sql: string, params: unknown[]) => Promise<unknown>} [write]
 */
async function appendApprovalAudit(event, write = run) {
    const { approvalId, runId = null, stepId = null, decidedBy = null, decision, comment = null, source = null } = event;
    await write(
        `INSERT INTO automation_approval_audit (id, approval_id, run_id, step_id, decided_by, decision, comment, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [crypto.randomUUID(), approvalId, runId, stepId, decidedBy, decision, comment, source],
    );
}

async function getApprovalAudit(approvalId) {
    const rows = await getAll(
        `SELECT id, approval_id, run_id, step_id, decided_by, decision, comment, source, ts
           FROM automation_approval_audit WHERE approval_id = $1 ORDER BY ts ASC`,
        [approvalId],
    );
    return rows.map(r => ({
        id: r.id, approvalId: r.approval_id, runId: r.run_id, stepId: r.step_id,
        decidedBy: r.decided_by, decision: r.decision, comment: r.comment,
        source: r.source, ts: r.ts,
    }));
}

/**
 * Org admins of `orgId` (user ids), capped. The fallback audience for a
 * deployment gate's reminder when four-eyes leaves nobody else to nudge:
 * on an unstaged row an org admin may decide (approvalService.canDecide).
 */
async function listOrgAdminIds(orgId, cap = 25) {
    if (!orgId) return [];
    const rows = await getAll(
        `SELECT id FROM users WHERE "organizationId" = $1 AND (role = 'admin' OR "orgRole" IN ('org_admin', 'admin')) ORDER BY id LIMIT $2`,
        [orgId, cap],
    );
    return rows.map(r => r.id);
}

module.exports = {
    listOrgAdminIds,
    APPROVAL_STATUSES,
    createApproval,
    getApproval,
    getApprovalForRunStep,
    listApprovals,
    getApprovalFacets,
    decideApproval,
    withdrawApproval,
    withApprovalBallot,
    getApprovalVotes,
    countPendingApprovalsForApp,
    markDueApprovalReminders,
    markDueApprovalEscalations,
    expireApprovalsForRuns,
    expireOverduePendingApprovals,
    cancelOrphanedPendingApprovals,
    appendApprovalAudit,
    getApprovalAudit,
    // For tests.
    _approvalsTest: { buildApprovalWhere, rowToApproval, encodeApprovalCursor, decodeApprovalCursor },
};

/**
 * @typedef ApprovalRow
 * @property {string} id
 * @property {string | null} [organization_id]
 * @property {string | null} [project_id]
 * @property {string | null} [project_title]
 * @property {string | null} [automation_id]
 * @property {string | null} [automation_title]
 * @property {string | null} [run_id]
 * @property {string | null} [root_run_id]
 * @property {string | null} [step_id]
 * @property {string | null} [source]
 * @property {string | null} [deployment_id]
 * @property {string | null} [requested_by]
 * @property {string | null} [studio_app_id]
 * @property {string | null} [action_id]
 * @property {Record<string, unknown> | null} [context]
 * @property {import('../../automation/approvalRulebook').OnDecidedHook | null} [on_decided]
 * @property {string | Date | null} [remind_at]
 * @property {string | Date | null} [reminder_sent_at]
 * @property {string | Date | null} [escalate_at]
 * @property {string | Date | null} [escalated_at]
 * @property {string | null} [escalate_to_user_id]
 * @property {string | null} [escalate_to_group_id]
 * @property {string} owner_id
 * @property {string | null} [assignee_user_id]
 * @property {string | null} [assignee_group_id]
 * @property {import('../../automation/approvalRulebook').ApprovalSeat[] | null} [approvers]
 * @property {string | null} [approval_rule]
 * @property {number | null} [quorum_count]
 * @property {import('../../automation/approvalRulebook').ApprovalStage[] | null} [approval_stages]
 * @property {unknown} [stage_participants]
 * @property {string | Date | null} [stage_entered_at]
 * @property {string | null} [stage]
 * @property {string | null} [final_approver_user_id]
 * @property {string | null} [final_approver_group_id]
 * @property {string} status
 * @property {string | null} [prompt]
 * @property {string | null} [details_md]
 * @property {unknown} [fields]
 * @property {Array<{ fileId: string, filename?: string, mimeType?: string, size?: number, label?: string | null, store?: string, [field: string]: unknown }> | null} [attachments]
 * @property {Record<string, unknown> | null} [answers]
 * @property {string | null} [decided_by]
 * @property {string | null} [decided_by_name]
 * @property {string | null} [decision_reason]
 * @property {string | Date | null} [decided_at]
 * @property {string | Date | null} [expires_at]
 * @property {string | Date} created_at
 * @property {string | Date} updated_at
 */

/**
 * @typedef CreateApprovalInput
 * @property {string | null} [organizationId]
 * @property {string | null} [automationId]
 * @property {string} [automationTitle]
 * @property {string | null} [projectId]
 * @property {string} [projectTitle]
 * @property {string | null} [runId]
 * @property {string | null} [rootRunId]
 * @property {string | null} [stepId]
 * @property {string} ownerId
 * @property {string | null} [assigneeUserId]
 * @property {string | null} [assigneeGroupId]
 * @property {string} [prompt]
 * @property {string | null} [detailsMd]
 * @property {unknown} [fields]
 * @property {unknown} [attachments]
 * @property {string | Date | null} [expiresAt]
 * @property {string} [source]
 * @property {string | null} [requestedBy]
 * @property {string | null} [studioAppId]
 * @property {string | null} [actionId]
 * @property {unknown} [context]
 * @property {unknown} [onDecided]
 * @property {string | Date | null} [remindAt]
 * @property {string | Date | null} [escalateAt]
 * @property {string | null} [escalateToUserId]
 * @property {string | null} [escalateToGroupId]
 * @property {unknown[] | null} [approvers]
 * @property {string | null} [approvalRule]
 * @property {number | null} [quorumCount]
 * @property {string | null} [finalApproverUserId]
 * @property {string | null} [finalApproverGroupId]
 * @property {unknown[] | null} [stages]
 * @property {unknown} [stageParticipants]
 * @property {string | null} [stageKey]
 * @property {string | null} [deploymentId]
 */

/**
 * @typedef VoteRow
 * @property {string} id
 * @property {string} approval_id
 * @property {string} stage
 * @property {number | null} [seat_index]
 * @property {string} voter_id
 * @property {string | null} [voter_name]
 * @property {string} decision
 * @property {string | null} [reason]
 * @property {unknown} [answers]
 * @property {string | Date} created_at
 */
