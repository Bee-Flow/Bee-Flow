/**
 * How Cowork runs really ended, read back (core/cowork/runOutcome.mts decides it, stores/coworkRunClose.mts writes it
 * as `cowork_runs.outcome_json`): for "Needs you" (usecases/coworkNeedsYou.mts), the status on Cowork's home
 * (usecases/coworkHome.mts: "Nothing to do") and for the automatic fix of a
 * reference (core/cowork/repairs/autoResolve.mts).
 *
 * Codes, ids and the plan's own references only: never a result or anything a run read. The error text of a failed
 * last run goes to the one place that classes it (`lastRunFailures`), which shows its class and never the text.
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db, Row } from './lib/coworkDb.mts';

const nodeRequire = createRequire(import.meta.url);

/** An item whose last finished run did not do its work: incomplete, or failed by its own AI's verdict. */
export interface RunProblem { itemId: string; runId: string; kind: 'incomplete' | 'ai_failed'; since: string | null }

/** One run of an item, as the automatic fix reads it. */
export interface JudgedRun {
    runId: string;
    status: string;
    planId: string | null;
    automationRunId: string | null;
    startedAt: string | null;
    outcome: { kind?: string; [key: string]: unknown } | null;
}

const FAILED_STATUS: ReadonlySet<string> = new Set(['error', 'failed', 'timeout', 'cancelled', 'incomplete']);

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
function parsed(v: unknown): { kind?: string; [key: string]: unknown } | null {
    if (typeof v !== 'string' || !v) return null;
    try {
        const out = JSON.parse(v) as unknown;
        return out && typeof out === 'object' && !Array.isArray(out) ? out as { kind?: string } : null;
    } catch { return null; }
}

/**
 * The newest finished run of an item that failed, for the one sentence "Needs you" says about it
 * (usecases/coworkRunWords.mts classes it). Its error text is handed over only to be classed, never to be shown.
 */
export interface FailedRun {
    itemId: string;
    id: string;
    status: string;
    error: string | null;
    planId: string | null;
    outcome: { kind: string; stepId: string | null; sourceStepId: string | null } | null;
    failure?: { stepId: string; errorClass: string | null; sourceStepId: string | null };
    since: string | null;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The step an outcome is about: its own, or (an incomplete run) that of its first list that did not resolve. */
function stepOf(facts: { [key: string]: unknown } | null): { stepId: string | null; sourceStepId: string | null } {
    const first = Array.isArray(facts?.unresolved) ? facts.unresolved[0] as Record<string, unknown> | undefined : undefined;
    const at = first && typeof first === 'object' ? first : facts;
    return { stepId: text(at?.stepId), sourceStepId: text(at?.sourceStepId) };
}

/** One failed last run, as its row keeps it. */
function failedRunOf(r: Row): FailedRun {
    const facts = parsed(r.outcome_json);
    const kind = text(facts?.kind);
    const at = stepOf(facts);
    const run: FailedRun = {
        itemId: String(r.schedule_id), id: String(r.id), status: String(r.status), error: text(r.error), planId: text(r.plan_id), since: iso(r.finished_at),
        outcome: kind ? { kind, ...at } : null,
    };
    if (kind === 'step_failed' && at.stepId) run.failure = { stepId: at.stepId, errorClass: text(facts?.errorClass), sourceStepId: at.sourceStepId };
    return run;
}

/** The newest finished run per item of one owner. */
const LAST_RUNS_SQL = `
    SELECT DISTINCT ON (r.schedule_id) r.schedule_id, r.id, r.status, r.outcome_json, r.finished_at, r.error, r.plan_id, r.review_resolution
      FROM cowork_runs r JOIN cowork_schedules s ON s.id = r.schedule_id
     WHERE s.user_id = $1 AND r.finished_at IS NOT NULL AND r.status <> 'waiting'
     ORDER BY r.schedule_id, r.started_at DESC, r.id DESC`;

export function makeCoworkRunOutcomes({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    async function lastRunProblems(userId: string): Promise<RunProblem[]> {
        await ready();
        const rows = await db.getAll(LAST_RUNS_SQL, [userId]);
        const out: RunProblem[] = [];
        for (const r of rows as Row[]) {
            const kind = parsed(r.outcome_json)?.kind;
            if (r.review_resolution === 'dismissed') continue;
            const problem = r.status === 'incomplete' ? 'incomplete' : r.status === 'error' && kind === 'ai_failed' ? 'ai_failed' : null;
            if (problem) out.push({ itemId: String(r.schedule_id), runId: String(r.id), kind: problem, since: iso(r.finished_at) });
        }
        return out;
    }

    /** How the newest finished run of each of the owner's items ended, as its outcome code (`nothing_to_do`, ...). */
    async function lastOutcomes(userId: string): Promise<Record<string, string>> {
        await ready();
        const out: Record<string, string> = {};
        for (const r of await db.getAll(LAST_RUNS_SQL, [userId]) as Row[]) {
            const kind = parsed(r.outcome_json)?.kind;
            if (typeof kind === 'string' && kind) out[String(r.schedule_id)] = kind;
        }
        return out;
    }

    /** The owner's items whose newest finished run failed, with what its sentence is read from. */
    async function lastRunFailures(userId: string): Promise<FailedRun[]> {
        await ready();
        const rows = await db.getAll(LAST_RUNS_SQL, [userId]) as Row[];
        return rows.filter((r) => r.review_resolution !== 'dismissed' && FAILED_STATUS.has(String(r.status ?? ''))).map(failedRunOf);
    }

    async function judgedRun(scheduleId: string, runId: string): Promise<JudgedRun | null> {
        await ready();
        const r = await db.getOne(
            'SELECT id, status, plan_id, automation_run_id, started_at, outcome_json FROM cowork_runs WHERE id = $1 AND schedule_id = $2 AND finished_at IS NOT NULL',
            [runId, scheduleId],
        );
        if (!r) return null;
        return {
            runId: String(r.id), status: String(r.status ?? ''), planId: r.plan_id ? String(r.plan_id) : null,
            automationRunId: r.automation_run_id ? String(r.automation_run_id) : null, startedAt: iso(r.started_at), outcome: parsed(r.outcome_json),
        };
    }

    return { lastRunProblems, lastRunFailures, lastOutcomes, judgedRun };
}

export type CoworkRunOutcomes = ReturnType<typeof makeCoworkRunOutcomes>;

let defaultStore: CoworkRunOutcomes | null = null;

/** The store on the server's pool, after the Cowork schema. */
export function coworkRunOutcomes(): CoworkRunOutcomes {
    if (!defaultStore) {
        defaultStore = makeCoworkRunOutcomes({ ready: () => (nodeRequire('./coworkStore.js') as { initDB: () => Promise<unknown> }).initDB() });
    }
    return defaultStore;
}
