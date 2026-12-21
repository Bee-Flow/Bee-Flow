/**
 * The report of a check before publication, and the full round that fills it.
 *
 * The report holds codes, counts and every test with its revision and status, never a row value.
 * A test of a part that did not change is listed as run (`part: 'unchanged'`), not as skipped.
 * A baseline report also holds the access contract and the names of the app, so the next
 * publication compares against them.
 *
 * The full round runs EVERY test of the app (app_run_tests {tier: 'full'}), in the app's test twin,
 * within STUDIO_APP_GOLIVE_BUDGET_MS. It is a job of the data job queue in its own `golive` lane
 * (kind `golive`, table `_app`; ./goLiveJob.mts runs it on the worker, STUDIO_APP_GOLIVE_WORKERS per
 * process, outside the warehouse's caps and switch): the queued or running row is its progress and
 * its lock, so a second check of the same app does not start next to the first. A process without
 * the queue (a test that hands in its own job port) runs the round in place, with the same row. A
 * round whose verdict is `infra` runs once more, labelled as the retry. When the verdict is green
 * the continuation publishes (a publication waits for its check, it never passes without it).
 */

import { createRequire } from 'node:module';
import type { Scope } from './release.mts';
import type { AccessContract } from './accessContract.mts';
import type { AppName } from './removedNames.mts';
import type { Judgement } from './judge.mts';
import type { FingerprintParts } from './fingerprint.mts';

const nodeRequire = createRequire(import.meta.url);

export const ROUND_TABLE = '_app';
export const ROUND_KIND = 'golive';

/** `code`: only `no_renderer`, a test that cannot run on this server at all (a code, never free text). */
export type ReportTest = { id: string; name: string; kind: string; revision: number; status: string; part: 'changed' | 'unchanged'; code?: 'no_renderer' };
/** `definitionVersion`: the version of the draft the tests ran on, when the run says it. */
export type RoundResult = { verdict: 'passed' | 'failed' | 'error' | 'infra' | 'not_run'; tests: ReportTest[]; retried: boolean; definitionVersion?: number; releaseId?: string };

type Obj = Record<string, unknown>;

/** The tests of a round as the report keeps them: id, name, kind, revision, status, changed part or not. */
export function reportTests(tests: Obj[], revisions: Map<string, number>, affected: Set<string>): ReportTest[] {
    return tests.map((t) => {
        const id = String(t.id);
        return {
            id, name: String(t.name ?? ''), kind: String(t.kind ?? 'action'),
            revision: Number(t.revision ?? revisions.get(id) ?? 1), status: String(t.status ?? 'not_run'),
            part: affected.has(id) ? 'changed' : 'unchanged',
            ...(t.status === 'infra' && t.code === 'no_renderer' ? { code: 'no_renderer' as const } : {}),
        };
    });
}

/** The tests of the previous publication's report that are gone now. */
export function removedTests(previous: Obj | null | undefined, current: Array<{ id: string }>): Array<{ id: string; name: string; revision?: number }> {
    const now = new Set(current.map((t) => t.id));
    const was = Array.isArray(previous?.tests) ? previous.tests as Obj[] : [];
    return was.filter((t) => !now.has(String(t.id))).map((t) => ({ id: String(t.id), name: String(t.name ?? t.id), revision: Number(t.revision ?? 0) || undefined }));
}

export type ReportInput = {
    tier: string; fingerprint: string; parts: FingerprintParts; platformVersion: string;
    judgement?: Judgement | null; round?: RoundResult | null;
    contract?: AccessContract | null; names?: AppName[] | null; acks?: Record<string, number>;
};

function countsOf(tests: ReportTest[]): Record<string, number> {
    const c: Record<string, number> = { tests: tests.length };
    for (const t of tests) c[t.status] = (c[t.status] ?? 0) + 1;
    return c;
}

/** The report document: codes and counts, tests with revision, and (baseline) the contract and names. */
export function buildReport(r: ReportInput): Obj {
    const tests = r.round?.tests ?? [];
    return {
        version: 1, tier: r.tier, fingerprint: r.fingerprint, parts: r.parts, platformVersion: r.platformVersion,
        verdict: r.round?.verdict ?? null, retried: r.round?.retried ?? false,
        counts: countsOf(tests), tests,
        outcome: r.judgement?.outcome ?? null, codes: r.judgement?.counts ?? {}, acks: r.acks ?? {},
        ...(r.contract ? { contract: r.contract } : {}),
        ...(r.names ? { names: r.names } : {}),
    };
}

// ── The full round ──────────────────────────────────────────────────────────

export type JobsPort = {
    start(appId: string, tableId: string, kind: string, rows: number, rulesHash?: string | null): Promise<string | null>;
    beat(jobId: string, p: { done: number; changed: number; errors: number }): Promise<boolean>;
    finish(jobId: string, status: 'done' | 'failed', p: { done: number; changed: number; errors: number }, error?: string | null): Promise<void>;
    latest(appId: string, tableId: string, kind: string): Promise<{ status: string; jobId: string; rows?: number; done?: number; startedAt?: string | null } | null>;
};

/** The data job queue's side of a round: queue it in the go-live lane (dataJobQueue.mts enqueue). */
export type QueuePort = {
    enqueue(input: { appId: string; orgId: string | null; tableId: string; kind: string; lane: 'golive'; trigger?: string; payload?: Obj | null }): Promise<{ jobId: string; existing: boolean }>;
};

export type RoundDeps = {
    jobs: () => JobsPort;
    /** The queue: a round is queued in the go-live lane and the worker runs it (./goLiveJob.mts). Absent: in place. */
    queue?: () => QueuePort;
    /** `onProgress` is told after each test, so the job row says how far the round is. */
    runTests: (args: Obj, userId: string, onProgress?: (done: number, total: number) => void, scope?: Scope) => Promise<Obj>;
    log: { warn(msg: string): void };
    /** How often the running round writes its job row (the store marks a silent job interrupted). */
    heartbeatMs?: number;
};

export type RoundRequest = {
    appId: string; ownerId: string; fingerprint: string; testCount: number;
    /** Who asked for the round, and the app's organisation: what the queued job carries to rebuild it. */
    actorId?: string; orgId?: string | null; scope?: Scope;
    revisions: Map<string, number>; affected: Set<string>;
    /** Saves the report; answers what the continuation needs. */
    onResult: (round: RoundResult) => Promise<void>;
    /**
     * The round ended without a result handled: its job was taken from it, it threw, or the result
     * handler threw. The waiting publication hears of it here, instead of waiting for good.
     */
    onLost?: () => Promise<void>;
};

const VERDICTS = new Set(['passed', 'failed', 'error', 'infra', 'not_run']);

async function runOnce(req: RoundRequest, deps: RoundDeps, progress?: Progress): Promise<Omit<RoundResult, 'retried'>> {
    const out = await deps.runTests({ appId: req.appId, tier: 'full' }, req.ownerId, progress?.told, req.scope);
    if (typeof out.error === 'string') return { verdict: 'infra', tests: [] };
    const verdict = VERDICTS.has(String(out.verdict)) ? out.verdict as RoundResult['verdict'] : 'error';
    const tests = Array.isArray(out.tests) ? out.tests as Obj[] : [];
    return {
        verdict: tests.length ? verdict : 'passed', tests: reportTests(tests, req.revisions, req.affected),
        ...(typeof out.definitionVersion === 'number' ? { definitionVersion: out.definitionVersion } : {}),
        ...(typeof out.releaseId === 'string' ? { releaseId: out.releaseId } : {}),
    };
}

/**
 * Keeps the job row alive while the round runs (every `heartbeatMs`): a silent job is marked
 * interrupted after the store's stale time, and a second round would start next to this one.
 * `lost()` turns true once a beat finds the job no longer running.
 */
function keepAlive(jobs: JobsPort, jobId: string, ms: number, progress: Progress): { lost: () => boolean; stop: () => void } {
    let lost = false;
    const timer = setInterval(() => {
        jobs.beat(jobId, { done: progress.done, changed: 0, errors: 0 }).then((alive) => { if (!alive) lost = true; }, () => {});
    }, Math.max(1, ms));
    timer.unref?.();
    return { lost: () => lost, stop: () => clearInterval(timer) };
}

/** How many tests of the round are done; each test that ends writes it to the job row at once. */
type Progress = { done: number; told: (done: number, total: number) => void };

function progressOf(jobs: JobsPort, jobId: string): Progress {
    const p: Progress = {
        done: 0,
        told: (done) => {
            p.done = done;
            jobs.beat(jobId, { done, changed: 0, errors: 0 }).catch(() => {});
        },
    };
    return p;
}

/** Tells the request its round ended without a result; never throws. */
async function lost(req: RoundRequest, deps: RoundDeps): Promise<void> {
    try { await req.onLost?.(); } catch (e) { deps.log.warn(`[golive] the end of the check of app ${req.appId} could not be kept: ${(e as Error)?.message}`); }
}

/**
 * Runs the round with its retry, then the result handler, and closes the job either way. A round
 * whose job was taken from it (interrupted as silent) stops: no verdict, no continuation, and the
 * request hears it ended (`onLost`), as it does when the round or its handler throws.
 */
async function runRound(jobId: string, req: RoundRequest, deps: Pick<RoundDeps, 'jobs' | 'runTests' | 'log' | 'heartbeatMs'>): Promise<void> {
    const jobs = deps.jobs();
    const progress = progressOf(jobs, jobId);
    const alive = keepAlive(jobs, jobId, deps.heartbeatMs ?? 20_000, progress);
    let round: RoundResult = { verdict: 'error', tests: [], retried: false };
    try {
        const first = await runOnce(req, deps, progress);
        round = first.verdict === 'infra' && !alive.lost() ? { ...(await runOnce(req, deps, progress)), retried: true } : { ...first, retried: false };
        const errors = round.tests.filter((t) => t.status !== 'passed').length;
        if (alive.lost() || !(await jobs.beat(jobId, { done: round.tests.length, changed: 0, errors }))) {
            deps.log.warn(`[golive] the check of app ${req.appId} lost its job; its verdict is dropped`);
            await lost(req, deps);
            return;
        }
        await req.onResult(round);
        await jobs.finish(jobId, 'done', { done: round.tests.length, changed: 0, errors });
    } catch (e) {
        deps.log.warn(`[golive] the check of app ${req.appId} failed: ${(e as Error)?.message}`);
        await jobs.finish(jobId, 'failed', { done: round.tests.length, changed: 0, errors: 0 }, 'The check stopped before its verdict.').catch(() => {});
        await lost(req, deps);
    } finally {
        alive.stop();
    }
}

/**
 * Starts the full round unless one runs for the app. Answers whether it started; the round goes on
 * in the background (`done` resolves when it is over, for a caller or a test that waits).
 */
export async function startFullRound(req: RoundRequest, deps: RoundDeps = defaultRoundDeps()): Promise<{ started: boolean; jobId: string | null; done: Promise<void> }> {
    if (deps.queue) {
        const payload = { actorId: req.actorId ?? req.ownerId, fingerprint: req.fingerprint, testCount: req.testCount, ...(req.scope ? { scope: req.scope } : {}) };
        const queued = await deps.queue().enqueue({ appId: req.appId, orgId: req.orgId ?? null, tableId: ROUND_TABLE, kind: ROUND_KIND, lane: 'golive', trigger: 'check', payload });
        return { started: !queued.existing, jobId: queued.jobId, done: Promise.resolve() };
    }
    const jobId = await deps.jobs().start(req.appId, ROUND_TABLE, ROUND_KIND, req.testCount, req.fingerprint);
    if (!jobId) return { started: false, jobId: null, done: Promise.resolve() };
    const done = runRound(jobId, req, deps);
    return { started: true, jobId, done };
}

/** A round that waits in the queue is on its way: it counts as running. */
const inProgress = (status: string | undefined): boolean => status === 'running' || status === 'queued';

/** Whether a check of the app is running (or queued) now, and its job. */
export async function runningRound(appId: string, deps: Pick<RoundDeps, 'jobs'> = defaultRoundDeps()): Promise<{ running: boolean; jobId: string | null }> {
    const job = await deps.jobs().latest(appId, ROUND_TABLE, ROUND_KIND);
    return { running: inProgress(job?.status), jobId: inProgress(job?.status) ? job?.jobId ?? null : null };
}

export type RoundProgress = { running: boolean; done: number; total: number; startedAt: string | null };

/** How far the newest check of the app is: tests done of the tests it runs, and when it started; null without one. */
export async function roundProgress(appId: string, deps: Pick<RoundDeps, 'jobs'> = defaultRoundDeps()): Promise<RoundProgress | null> {
    const job = await deps.jobs().latest(appId, ROUND_TABLE, ROUND_KIND);
    if (!job) return null;
    return { running: inProgress(job.status), done: job.done ?? 0, total: job.rows ?? 0, startedAt: job.startedAt ?? null };
}

/** What the worker hands a claimed round: its beat (false once the claim is lost) and where its progress goes. */
export type ClaimedRoundPort = {
    beat: (counts: { rowsIn: number; rejected: number }) => Promise<boolean>;
    progress: (done: number, total: number) => Promise<boolean>;
};
/** How a round the worker ran ended, as the worker's answer (warehouse/jobKinds.mts JobAnswer). */
export type ClaimedRoundEnd = { status: 'done' | 'failed'; rowsIn: number; rejected: number; error: string | null } | { lost: true };

/**
 * Runs a round the worker claimed (./goLiveJob.mts): the same round, retry and continuation as in
 * place, its progress and its end written through the claim instead of a job row of its own.
 */
export async function runClaimedRound(jobId: string, req: RoundRequest, port: ClaimedRoundPort, deps: Pick<RoundDeps, 'runTests' | 'log' | 'heartbeatMs'> = defaultRoundDeps()): Promise<ClaimedRoundEnd> {
    let end: ClaimedRoundEnd = { lost: true };
    const jobs: JobsPort = {
        start: async () => jobId,
        latest: async () => null,
        beat: async (_id, p) => {
            const alive = await port.beat({ rowsIn: p.done, rejected: p.errors });
            if (alive) await port.progress(p.done, req.testCount);
            return alive;
        },
        finish: async (_id, status, p, error) => { end = { status, rowsIn: p.done, rejected: p.errors, error: error ?? null }; },
    };
    await runRound(jobId, req, { ...deps, jobs: () => jobs });
    return end;
}

export function defaultRoundDeps(): RoundDeps {
    const tableJobs = nodeRequire('../../stores/studioAppData/tableJobs.mts') as typeof import('../../stores/studioAppData/tableJobs.mts');
    return {
        jobs: () => tableJobs.tableJobStore(),
        queue: () => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue(),
        runTests: (args, userId, onProgress, checkScope) => {
            const tests = nodeRequire('../appTests/runTests.mts') as typeof import('../appTests/runTests.mts');
            return tests.runTests(args, userId, { ...tests.defaultTestDeps(), checkScope, ...(onProgress ? { onProgress } : {}) });
        },
        log: nodeRequire('../../telemetry/log') as { warn(msg: string): void },
        heartbeatMs: tableJobs.HEARTBEAT_SECONDS * 1000,
    };
}
