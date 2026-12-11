/**
 * The plans of Cowork items (next to stores/coworkStore.js, which re-exports these; schema in
 * ./ddl/cowork-plans-2026-11.js).
 *
 *   - an item names the automation its plan is made from (`plan_automation_id`) and the approved plan a run executes
 *     (`plan_id`);
 *   - approving writes the plan AS APPROVED as a new version and points the item at it, in one transaction: an item
 *     never points at a plan that was not written, and two approvals at once give two versions, never one row twice;
 *   - taking the plan off clears both pointers; the approved versions stay as the item's history until it is deleted.
 *
 * Who may do this is the caller's question (the item's owner, usecases/coworkPlan.mts); every statement is keyed on
 * the schedule.
 */

import { createRequire } from 'node:module';
import { openRow, ownerOf, sealColumn } from './cowork/coworkSeal.mts';
import { randomUUID } from 'node:crypto';

import { keepBriefBefore, storedBriefIn, type StoredBrief } from './coworkBrief.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }> };
type Db = {
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
    withTransaction: <T>(fn: (client: Client) => Promise<T>) => Promise<T>;
};

/** One approved plan. `definition` and `permissions` are exactly what was approved. */
export interface ApprovedPlan {
    id: string;
    scheduleId: string;
    automationId: string;
    version: number;
    definition: unknown;
    permissions: unknown;
    fingerprint: string;
    approvedBy: string;
    approvedAt: string | null;
    /** The instructions it was made from (core/cowork/plan/planBrief.mts); null: not known. */
    briefHash?: string | null;
    /** The instructions it goes with (./coworkBrief.mts); null: not kept. */
    brief?: StoredBrief | null;
}

/** A run that followed a plan: the plan it ran, and the automation run that holds its steps (null: it never started). */
/** A stored JSON list of step ids; none when absent or unreadable. */
function stepList(value: unknown): string[] {
    if (typeof value !== 'string' || !value) return [];
    try {
        const list = JSON.parse(value) as unknown;
        return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export interface PlanRun {
    runId: string;
    automationRunId: string | null;
    plan: ApprovedPlan;
    /** The level the run started with; null for a run from before levels (it asked nothing more). */
    independence: string | null;
    /** The steps it let go on their own (core/cowork/planTrust.mts). */
    trustedSteps: string[];
}

export interface ApproveInput {
    scheduleId: string;
    automationId: string;
    definition: unknown;
    permissions: unknown;
    fingerprint: string;
    approvedBy: string;
    /** The instructions the plan was made from; undefined: those the item's plan was made from. */
    briefHash?: string | null;
    /** The sentence of the item from this approval on (a change its owner asked for); undefined: as it is. */
    brief?: string | null;
    /** All its instructions from this approval on (an earlier version brought back); undefined: as they are. */
    instructions?: StoredBrief | null;
    /** The instructions this version goes with, kept with it; undefined: not known. */
    keptBrief?: StoredBrief | null;
}

function parse(text: unknown): unknown {
    if (typeof text !== 'string') return null;
    try { return JSON.parse(text); } catch { return null; }
}

function rowToPlan(r: Row | null | undefined): ApprovedPlan | null {
    if (!r) return null;
    return {
        id: String(r.id),
        scheduleId: String(r.schedule_id),
        automationId: String(r.automation_id),
        version: Number(r.version),
        definition: parse(r.definition_json),
        permissions: parse(r.permissions_json),
        fingerprint: String(r.fingerprint),
        approvedBy: String(r.approved_by),
        approvedAt: r.approved_at ? new Date(r.approved_at as string).toISOString() : null,
        briefHash: r.brief_hash ? String(r.brief_hash) : null,
        brief: storedBriefIn(r.brief_json),
    };
}

export interface AttachOptions {
    onlyIfNone?: boolean;
    replaceId?: string;
    /** The instructions it was made from (core/cowork/plan/planBrief.mts); null: not known. */
    briefHash?: string | null;
    /** Where its test stands as it is named (./coworkPlanTries.mts). */
    tryRecord?: unknown;
    /** Only while this making of the steps is the item's running one (./coworkPlanJobs.mts). */
    jobId?: string | null;
}

/** Its owner chose to take the plan off, so an item that waited for its steps (./coworkSetup.mts) waits no longer. */
const DETACH_SQL = `
    UPDATE cowork_schedules SET plan_automation_id = NULL, plan_id = NULL, plan_brief_hash = NULL,
           setup_state = CASE WHEN setup_state IN ('wanted', 'failed') THEN 'ai' ELSE setup_state END
     WHERE id = $1`;

/** The item's plan is this one from now on, with the instructions that come with it (sealed for its owner). */
async function pointAt(client: Client, input: ApproveInput, planId: string, owner: string): Promise<void> {
    const prompt = await sealColumn('item', input.scheduleId, owner, 'prompt', input.instructions?.prompt ?? input.brief ?? null);
    await client.query(
        `UPDATE cowork_schedules SET plan_id = $2, plan_automation_id = $3, prompt = COALESCE($4, prompt),
                enabled_apps = CASE WHEN $6::boolean THEN $7 ELSE enabled_apps END, model_tier = CASE WHEN $6::boolean THEN COALESCE($8, model_tier) ELSE model_tier END,
                plan_brief_hash = (SELECT p.brief_hash FROM cowork_plans p WHERE p.id = $2),
                last_status = CASE WHEN $5::boolean AND last_status IN ('error', 'failed', 'timeout', 'incomplete') THEN 'pending' ELSE last_status END
          WHERE id = $1`,
        // A person approved these steps after a run that failed: that failure is of the steps before them.
        [input.scheduleId, planId, input.automationId, prompt ?? null, !input.approvedBy.startsWith('cowork:'),
            !!input.instructions, input.instructions?.enabledApps ? JSON.stringify(input.instructions.enabledApps) : null, input.instructions?.modelTier ?? null],
    );
}

export function makeCoworkPlans({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /**
     * Name the automation this item's plan is made from. An approved plan, if any, stays until a new one is approved.
     * `onlyIfNone`: only when the item names none yet (the planner, which drafted for an item without a plan). Answers
     * whether the item now names it. With it, in the same statement: which instructions it was made from, and where its
     * test stands, so a making that is cut off leaves no plan that says neither.
     */
    async function attachPlanAutomation(scheduleId: string, automationId: string, { onlyIfNone = false, replaceId, briefHash = null, tryRecord = null, jobId = null }: AttachOptions = {}): Promise<boolean> {
        await ready();
        const set = 'plan_automation_id = $2::text, plan_brief_hash = $3::text, plan_try_json = COALESCE($4::text, plan_try_json)';
        const params = [scheduleId, automationId, briefHash, tryRecord ? JSON.stringify(tryRecord) : null, jobId];
        // A making that was stopped, or that a newer one took over from, no longer changes the item.
        const ours = `($5::text IS NULL OR EXISTS (SELECT 1 FROM cowork_plan_jobs j WHERE j.schedule_id = $1 AND j.job_id = $5 AND j.status = 'running'))`;
        const row = replaceId
            ? await db.getOne(`UPDATE cowork_schedules SET ${set}, plan_id = NULL WHERE id = $1 AND plan_automation_id = $6::text AND ${ours} RETURNING id`, [...params, replaceId])
            : await db.getOne(`UPDATE cowork_schedules SET ${set} WHERE id = $1 AND (NOT $6::boolean OR plan_automation_id IS NULL) AND ${ours} RETURNING id`, [...params, onlyIfNone]);
        return !!row;
    }

    /** Take the plan off the item: it runs as a prompt or as its agent again. */
    async function detachPlan(scheduleId: string): Promise<void> {
        await ready();
        await db.run(DETACH_SQL, [scheduleId]);
    }

    /** Write the plan as approved, as the item's next version, and point the item at it. */
    async function approvePlan(input: ApproveInput): Promise<ApprovedPlan> {
        await ready();
        return db.withTransaction(async (client) => {
            // The item's row is the lock: two approvals of one item take their version numbers one after the other.
            const { rows: [held] } = await client.query('SELECT * FROM cowork_schedules WHERE id = $1 FOR UPDATE', [input.scheduleId]);
            if (!held) throw new Error(`Cowork item ${input.scheduleId} does not exist`);
            const item = await openRow('item', held);
            if (input.instructions ?? input.brief) await keepBriefBefore(client, item, input.instructions ? { ...input.instructions } : { prompt: input.brief });
            const last = await client.query('SELECT COALESCE(MAX(version), 0)::int AS v FROM cowork_plans WHERE schedule_id = $1', [input.scheduleId]);
            const version = (Number(last.rows[0]?.v) || 0) + 1;
            const inserted = await client.query(
                `INSERT INTO cowork_plans (id, schedule_id, automation_id, version, definition_json, permissions_json, fingerprint, approved_by, brief_hash, brief_json)
                 SELECT $1::text, s.id, $3::text, $4::int, $5::text, $6::text, $7::text, $8::text, CASE WHEN $9::boolean THEN $10::text ELSE s.plan_brief_hash END,
                        COALESCE($11::text, (SELECT k.brief_json FROM cowork_plans k WHERE k.schedule_id = s.id AND k.brief_json IS NOT NULL
                             AND k.brief_hash = CASE WHEN $9::boolean THEN $10::text ELSE s.plan_brief_hash END ORDER BY k.version DESC LIMIT 1))
                   FROM cowork_schedules s WHERE s.id = $2 RETURNING *`,
                [randomUUID(), input.scheduleId, input.automationId, version, JSON.stringify(input.definition), JSON.stringify(input.permissions), input.fingerprint, input.approvedBy,
                    input.briefHash !== undefined, input.briefHash ?? null, input.keptBrief ? JSON.stringify(input.keptBrief) : null],
            );
            const plan = rowToPlan(inserted.rows[0]) as ApprovedPlan;
            await pointAt(client, input, plan.id, String(item.user_id));
            return plan;
        });
    }

    return { attachPlanAutomation, detachPlan, approvePlan, ...makeCoworkPlanReads({ db, ready }) };
}

/** The approved plan of an item, the plan its runs followed, and how independent it may be. */
function makeCoworkPlanReads({ db, ready }: { db: Db; ready: () => Promise<unknown> }) {
    /** The approved plan a run of this item executes: the one the item points at, and only if it is this item's. */
    async function getApprovedPlan(scheduleId: string): Promise<ApprovedPlan | null> {
        await ready();
        return rowToPlan(await db.getOne(
            `SELECT p.* FROM cowork_plans p JOIN cowork_schedules s ON s.plan_id = p.id
              WHERE s.id = $1 AND p.schedule_id = s.id`,
            [scheduleId],
        ));
    }

    /**
     * Note on a run of a plan which plan it ran and which automation run holds its step trace. Answers where the run
     * stands at that instant: closed meanwhile (`ours` false), or stopped by its owner. A stop asked after this answer
     * finds the automation run on the row and cancels it.
     */
    async function linkPlanRun(runId: string | null | undefined, { planId, automationRunId, independence, trustedSteps }: { planId: string; automationRunId?: string | null; independence?: string | null; trustedSteps?: string[] | null }): Promise<{ ours: boolean; stop: boolean }> {
        if (!runId) return { ours: true, stop: false };
        await ready();
        const row = await db.getOne(
            `UPDATE cowork_runs SET plan_id = $2, automation_run_id = COALESCE($3, automation_run_id), independence = COALESCE($4, independence),
                    trusted_steps = COALESCE($5, trusted_steps) WHERE id = $1 RETURNING stop_requested, finished_at`,
            [runId, planId, automationRunId ?? null, independence ?? null, trustedSteps ? JSON.stringify(trustedSteps) : null],
        );
        return { ours: !!row && !row.finished_at, stop: row?.stop_requested === true };
    }

    /** The owner's choice of how independent the item's plan may be (NULL: not chosen). */
    async function setIndependence(scheduleId: string, level: string | null): Promise<void> {
        await ready();
        await db.run('UPDATE cowork_schedules SET independence = $2 WHERE id = $1', [scheduleId, level]);
    }

    /**
     * Runs of this version of the plan its owner let through, since the last one they stopped: a run that waited for
     * a decision and then ended well. "On its own" is offered from ON_ITS_OWN_AFTER on (core/cowork/plan/planIndependence.mts).
     */
    async function countLetThrough(scheduleId: string, planId: string): Promise<number> {
        await ready();
        const row = await db.getOne(
            `SELECT COUNT(*)::int AS n FROM cowork_runs r
              WHERE r.schedule_id = $1 AND r.plan_id = $2 AND r.status = 'success' AND r.decided_at IS NOT NULL
                AND r.decided_at > COALESCE((SELECT MAX(x.decided_at) FROM cowork_runs x
                     WHERE x.schedule_id = $1 AND x.plan_id = $2 AND x.status = 'error' AND x.decided_at IS NOT NULL), '-infinity'::timestamptz)`,
            [scheduleId, planId],
        );
        return Number(row?.n ?? 0);
    }

    /**
     * The plan one run of this item followed, as it was approved then (a later approval does not rewrite history).
     * Null for a run of another item, a run that followed no plan, and a plan that is not this item's.
     */
    async function getPlanRun(scheduleId: string, runId: string): Promise<PlanRun | null> {
        await ready();
        const row = await db.getOne(
            `SELECT p.*, r.automation_run_id AS run_automation_run_id, r.independence AS run_independence, r.trusted_steps AS run_trusted_steps
               FROM cowork_runs r JOIN cowork_plans p ON p.id = r.plan_id
              WHERE r.id = $2 AND r.schedule_id = $1 AND p.schedule_id = r.schedule_id`,
            [scheduleId, runId],
        );
        const plan = rowToPlan(row);
        if (!row || !plan) return null;
        const independence = row.run_independence ? String(row.run_independence) : null;
        return { runId, automationRunId: row.run_automation_run_id ? String(row.run_automation_run_id) : null, plan, independence, trustedSteps: stepList(row.run_trusted_steps) };
    }

    return { getApprovedPlan, linkPlanRun, getPlanRun, setIndependence, countLetThrough };
}

/**
 * The journeys of plan runs (core/cowork/planHeldDefinition.mts, core/cowork/planRunFollowUp.mts): which approved plan
 * a journey of the engine runs, and the runs that wait for their owner's decision.
 */
export function makeCoworkPlanJourneys({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /**
     * The approved plan a journey of the automation engine is running, by the engine's run id of its first leg: what
     * the run continues on after a pause. Null for a run no Cowork run started.
     */
    async function getPlanOfAutomationRun(automationRunId: string): Promise<(ApprovedPlan & { runId: string; userId: string; title: string | null; independence: string | null; trustedSteps: string[] }) | null> {
        await ready();
        const row = await db.getOne(
            `SELECT p.*, r.id AS cowork_run_id, r.independence AS run_independence, r.trusted_steps AS run_trusted_steps, s.user_id AS owner_id, s.title AS item_title
               FROM cowork_runs r
               JOIN cowork_plans p ON p.id = r.plan_id AND p.schedule_id = r.schedule_id
               JOIN cowork_schedules s ON s.id = r.schedule_id
              WHERE r.automation_run_id = $1
              ORDER BY r.started_at DESC LIMIT 1`,
            [automationRunId],
        );
        const plan = rowToPlan(row);
        if (!row || !plan) return null;
        return {
            ...plan, runId: String(row.cowork_run_id), userId: String(row.owner_id), title: row.item_title ? String(row.item_title) : null,
            independence: row.run_independence ? String(row.run_independence) : null,
            trustedSteps: stepList(row.run_trusted_steps),
        };
    }

    /**
     * Close a Cowork run that was waiting for a decision, once its journey ended. Only a run that is still waiting is
     * changed (a second report of the same end changes nothing); answers whether it was.
     */
    async function closeWaitingRun(runId: string, end: { status: 'success' | 'error' | 'incomplete' | 'stopped'; result: string | null; error: string | null; outcome?: { kind: string } | null }): Promise<boolean> {
        await ready();
        const runOwner = await ownerOf('run', runId, db.getOne);
        if (!runOwner) return false;
        const closed = await db.getOne(
            `UPDATE cowork_runs
                SET status = $2, result = COALESCE($3, result), error = $4, produced_output = $5, decided_at = NOW(),
                    outcome_json = COALESCE($6, outcome_json),
                    duration_ms = GREATEST(0, EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::int, finished_at = NOW()
              WHERE id = $1 AND status = 'waiting'
          RETURNING id, schedule_id`,
            [runId, end.status, await sealColumn('run', runId, runOwner, 'result', end.result), end.error, end.status === 'success' && !!end.result, end.outcome ? JSON.stringify(end.outcome) : null],
        );
        if (!closed) return false;
        // The item says how its latest run went: this one, unless a newer run has started since. Sealed for its owner.
        const lastResult = await sealColumn('item', String(closed.schedule_id), runOwner, 'last_result', end.result ?? end.error ?? null);
        await db.run(
            `UPDATE cowork_schedules SET last_status = $2, last_result = COALESCE($3, last_result)
              WHERE id = $1 AND NOT EXISTS (
                  SELECT 1 FROM cowork_runs n WHERE n.schedule_id = $1 AND n.started_at > (SELECT started_at FROM cowork_runs WHERE id = $4))`,
            [closed.schedule_id, end.status, lastResult, runId],
        );
        return true;
    }

    /** Plan runs that wait for a decision, oldest first, after the cursor `after`, with the journey each belongs to. */
    async function listWaitingRuns(limit: number, after: { startedAt: string; id: string } | null = null): Promise<Array<{ id: string; automationRunId: string; startedAt: string }>> {
        await ready();
        const rows = await db.getAll(
            `SELECT id, automation_run_id, started_at FROM cowork_runs
              WHERE status = 'waiting' AND automation_run_id IS NOT NULL
                AND ($2::timestamptz IS NULL OR (started_at, id) > ($2::timestamptz, $3::text))
              ORDER BY started_at ASC, id ASC LIMIT $1`,
            [Math.max(1, Math.min(500, Math.floor(limit) || 1)), after?.startedAt ?? null, after?.id ?? null],
        );
        return rows.map((r) => ({ id: String(r.id), automationRunId: String(r.automation_run_id), startedAt: new Date(r.started_at as string).toISOString() }));
    }

    return { getPlanOfAutomationRun, closeWaitingRun, listWaitingRuns };
}
