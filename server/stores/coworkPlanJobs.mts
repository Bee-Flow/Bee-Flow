/**
 * Making the steps of an item, or changing them, as a JOB that outlives the request that started it
 * (cowork_plan_jobs, one row per item: the last job; usecases/coworkPlanJob.mts runs it).
 *
 *   - CLAIM. One statement starts a job, unless one is running: of two starts, one gets the job and the other reads it
 *     (that is what makes starting idempotent). A running job is taken over only when it is silent (its server
 *     stopped), or when it makes steps from other instructions than the ones that are saved now.
 *   - ALIVE. The server that runs it says so now and then (`beat`), and hears there that its owner stopped it or that
 *     another job took over. Every write names the job, so one that was taken over changes nothing any more.
 *   - CLOSED. A silent job is closed as failed ('interrupted') by whoever notices: a read, the next start, the sweep.
 *
 * What is kept is the plan's own step titles, codes and the planner's words about the plan: never a value a step read.
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db, Row } from './lib/coworkDb.mts';

const nodeRequire = createRequire(import.meta.url);

export type PlanJobKind = 'make' | 'change';
export type PlanJobStatus = 'running' | 'done' | 'failed' | 'stopped';
export type PlanJobPhase = 'thinking' | 'drafted' | 'saving' | 'trying' | 'repairing' | 'replaying';

/** One step of the draft, as the page shows it. */
export interface PlanJobStep { id: string; title: string; kind: string; app?: string | null; type?: string }
/** The step its test is at. */
export interface PlanJobTestStep { id: string; number: number; total: number; title: string; kind: string; app: string | null; type: string }

export interface PlanJobProgress { round: number; steps: PlanJobStep[]; step: PlanJobTestStep | null }

export interface PlanJob {
    scheduleId: string;
    jobId: string;
    kind: PlanJobKind;
    status: PlanJobStatus;
    phase: PlanJobPhase | null;
    progress: PlanJobProgress;
    briefHash: string | null;
    /** The automation it stored the steps in; null until it did. */
    automationId: string | null;
    /** The automation run of its test, while and after it runs. */
    tryId: string | null;
    errorCode: string | null;
    errorText: string | null;
    summary: string | null;
    startedAt: string;
    finishedAt: string | null;
}

/** A running job that did not say it is alive for this long is over. */
export const JOB_SILENT_MS = 60_000;

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const NO_PROGRESS: PlanJobProgress = Object.freeze({ round: 0, steps: [], step: null });

function progressOf(v: unknown): PlanJobProgress {
    if (typeof v !== 'string' || !v) return NO_PROGRESS;
    try { return { ...NO_PROGRESS, ...(JSON.parse(v) as Partial<PlanJobProgress>) }; } catch { return NO_PROGRESS; }
}

function jobOf(r: Row): PlanJob {
    return {
        scheduleId: String(r.schedule_id), jobId: String(r.job_id), kind: r.kind === 'change' ? 'change' : 'make',
        status: String(r.status) as PlanJobStatus, phase: text(r.phase) as PlanJobPhase | null, progress: progressOf(r.progress_json),
        briefHash: text(r.brief_hash), automationId: text(r.automation_id), tryId: text(r.try_id),
        errorCode: text(r.error_code), errorText: text(r.error_text), summary: text(r.summary),
        startedAt: iso(r.started_at) as string, finishedAt: iso(r.finished_at),
    };
}

const SILENT = `cowork_plan_jobs.heartbeat_at < NOW() - (${JOB_SILENT_MS} * INTERVAL '1 millisecond')`;
/** A task that waits for its steps hears that their making was cut off, with the same statement that closes the job. */
const CLOSE_SILENT = (which: string) => `
    WITH closed AS (
        UPDATE cowork_plan_jobs SET status = 'failed', error_code = 'interrupted', finished_at = NOW()
         WHERE status = 'running' AND ${SILENT} AND ${which}
         RETURNING schedule_id, kind
    ), s AS (
        UPDATE cowork_schedules SET setup_state = 'failed', setup_json = (COALESCE(NULLIF(setup_json, ''), '{}')::jsonb || '{"cause":"interrupted"}'::jsonb)::text
         WHERE id IN (SELECT schedule_id FROM closed WHERE kind = 'make') AND setup_state = 'wanted' AND plan_automation_id IS NULL
    )
    SELECT schedule_id FROM closed`;

export interface JobEnd { status: Exclude<PlanJobStatus, 'running'>; errorCode?: string | null; errorText?: string | null; summary?: string | null }

export function makeCoworkPlanJobs({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}) {
    /** Start a job for this item; null while another one is running (read that one). */
    async function claim(input: { scheduleId: string; jobId: string; kind: PlanJobKind; briefHash: string | null }): Promise<PlanJob | null> {
        await ready();
        const row = await db.getOne(
            `INSERT INTO cowork_plan_jobs (schedule_id, job_id, kind, status, phase, brief_hash) VALUES ($1, $2, $3, 'running', 'thinking', $4)
             ON CONFLICT (schedule_id) DO UPDATE SET
                 job_id = EXCLUDED.job_id, kind = EXCLUDED.kind, status = 'running', phase = 'thinking', brief_hash = EXCLUDED.brief_hash,
                 progress_json = NULL, automation_id = NULL, try_id = NULL, error_code = NULL, error_text = NULL, summary = NULL,
                 cancel_requested = FALSE, started_at = NOW(), heartbeat_at = NOW(), finished_at = NULL
             WHERE cowork_plan_jobs.status <> 'running' OR ${SILENT}
                OR (EXCLUDED.kind = 'make' AND cowork_plan_jobs.kind = 'make' AND cowork_plan_jobs.brief_hash IS DISTINCT FROM EXCLUDED.brief_hash)
             RETURNING *`,
            [input.scheduleId, input.jobId, input.kind, input.briefHash],
        );
        return row ? jobOf(row) : null;
    }

    /** It is alive. `ours` is false when another job took over or it was closed; `stop`, when its owner stopped it. */
    async function beat(scheduleId: string, jobId: string): Promise<{ ours: boolean; stop: boolean }> {
        await ready();
        const row = await db.getOne(`UPDATE cowork_plan_jobs SET heartbeat_at = NOW() WHERE schedule_id = $1 AND job_id = $2 AND status = 'running' RETURNING cancel_requested`, [scheduleId, jobId]);
        return { ours: !!row, stop: row?.cancel_requested === true };
    }

    /** Where it stands. */
    async function setProgress(scheduleId: string, jobId: string, phase: PlanJobPhase, progress: PlanJobProgress): Promise<void> {
        await ready();
        await db.run(
            `UPDATE cowork_plan_jobs SET phase = $3, progress_json = $4, heartbeat_at = NOW() WHERE schedule_id = $1 AND job_id = $2 AND status = 'running'`,
            [scheduleId, jobId, phase, JSON.stringify(progress)],
        );
    }

    /** What it stored or started: the automation of the steps, the run of its test. */
    async function note(scheduleId: string, jobId: string, { automationId = null, tryId = null }: { automationId?: string | null; tryId?: string | null }): Promise<void> {
        await ready();
        await db.run(
            `UPDATE cowork_plan_jobs SET automation_id = COALESCE($3, automation_id), try_id = COALESCE($4, try_id) WHERE schedule_id = $1 AND job_id = $2 AND status = 'running'`,
            [scheduleId, jobId, automationId, tryId],
        );
    }

    /** It ended. Answers false when it was not the running one any more (it was closed or taken over). */
    async function finish(scheduleId: string, jobId: string, end: JobEnd): Promise<boolean> {
        await ready();
        const row = await db.getOne(
            `UPDATE cowork_plan_jobs SET status = $3, error_code = $4, error_text = $5, summary = $6, finished_at = NOW()
              WHERE schedule_id = $1 AND job_id = $2 AND status = 'running' RETURNING job_id`,
            [scheduleId, jobId, end.status, end.errorCode ?? null, end.errorText?.slice(0, 1000) ?? null, end.summary?.slice(0, 4000) ?? null],
        );
        return !!row;
    }

    /** Its owner stops it. Answers the job that will stop, or null when none runs. */
    async function requestStop(scheduleId: string): Promise<PlanJob | null> {
        await ready();
        const row = await db.getOne(`UPDATE cowork_plan_jobs SET cancel_requested = TRUE WHERE schedule_id = $1 AND status = 'running' RETURNING *`, [scheduleId]);
        return row ? jobOf(row) : null;
    }

    /** Close silent jobs, of one item or of all; answers how many. */
    async function closeSilent(scheduleId: string | null = null): Promise<number> {
        await ready();
        return (await db.getAll(CLOSE_SILENT('($1::text IS NULL OR schedule_id = $1)'), [scheduleId])).length;
    }

    /** The item's last job, closed first when it is silent; null when there was none. */
    async function getJob(scheduleId: string): Promise<PlanJob | null> {
        await ready();
        const read = async () => db.getOne(`SELECT *, (status = 'running' AND ${SILENT}) AS silent FROM cowork_plan_jobs WHERE schedule_id = $1`, [scheduleId]);
        const row = await read();
        if (!row) return null;
        if (row.silent !== true) return jobOf(row);
        await closeSilent(scheduleId);
        const closed = await read();
        return closed ? jobOf(closed) : null;
    }

    /** The last job of each of one owner's items that had one, by item. */
    async function jobsOf(userId: string): Promise<Record<string, PlanJob>> {
        await ready();
        const rows = await db.getAll(
            `SELECT cowork_plan_jobs.*, (cowork_plan_jobs.status = 'running' AND ${SILENT}) AS silent
               FROM cowork_plan_jobs JOIN cowork_schedules s ON s.id = cowork_plan_jobs.schedule_id WHERE s.user_id = $1`,
            [userId],
        );
        const out: Record<string, PlanJob> = {};
        for (const r of rows) {
            const job = jobOf(r);
            out[job.scheduleId] = r.silent === true ? { ...job, status: 'failed', errorCode: 'interrupted' } : job;
        }
        if (rows.some((r) => r.silent === true)) await closeSilent();
        return out;
    }

    return { claim, beat, setProgress, note, finish, requestStop, closeSilent, getJob, jobsOf };
}

export type CoworkPlanJobs = ReturnType<typeof makeCoworkPlanJobs>;

let defaultStore: CoworkPlanJobs | null = null;

/** The store on the server's pool, after the Cowork schema. */
export function coworkPlanJobs(): CoworkPlanJobs {
    if (!defaultStore) {
        defaultStore = makeCoworkPlanJobs({ ready: () => (nodeRequire('./coworkStore.js') as { initDB: () => Promise<unknown> }).initDB() });
    }
    return defaultStore;
}
