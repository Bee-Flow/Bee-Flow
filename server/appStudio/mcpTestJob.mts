/**
 * Optional app_run_action test jobs. The background registry, heartbeat,
 * cancellation and run store survive a client disconnect. An isolated test
 * uses the saved-test host inside a leased twin, with no live fallback.
 * A separately authorised model preview uses the read-only dry-run host.
 * Neither mode stores a row, input, model answer or provider error in the report.
 */
import { runInTestWorld } from '../utils/testWorld.mts';
import { PREVIEW_JOB_LOCK, TEST_JOB_LOCK, actionRunStore } from '../stores/studioAppData/actionRuns.mts';
import { modelPreview, modelPreviewRequest } from './mcpModelPreview.mts';
import type { ActionRunRow } from '../stores/studioAppData/actionRuns.mts';
import { newRunId, RUN_ID_RE } from '../stores/studioAppData/runPolicy.mts';
import { isObject } from './mcpRunActionPolicy.mts';
import type { Obj } from './mcpRunActionPolicy.mts';
import { writesRows } from './mcpRunHost.mts';
import type { App, RunDeps, RunOnceOptions, RunReport, RunTarget } from './mcpRunHost.mts';
import { scopeBodyLimit } from './runBodyLimit.mts';
import { openTwin } from './goLive/twin.mts';
import type { TwinSession } from './goLive/twin.mts';
import { capacityRefusal } from './backgroundRun.mts';
import { withDefaults } from './backgroundRunParts.mts';
import { readCancel, writeProgress } from './backgroundRunBudget.mts';
import { activeMsOf, isShuttingDown, launch, newJob, running, stopReason } from './backgroundRunJob.mts';
import type { Job } from './backgroundRunJob.mts';
import type { StepEndEvent } from './sequenceWalk.mts';

type Failure = { error: string };
type Control = { op: 'status' | 'cancel'; jobId: string };
type Request = { op: 'start'; given: Obj | null; modelSteps: number | null } | Control;
type JobReport = RunReport & { jobId: string; status: string; progress: Obj; summary?: unknown; code?: string };
type RunOnce = (target: RunTarget, options: RunOnceOptions, given: RunDeps) => Promise<{ report: RunReport; executed: number }>;
type Plan = { target: RunTarget; action: Obj; opts: RunOnceOptions; given: Obj | null; modelSteps: number | null; deps: RunDeps; runOnce: RunOnce };
type Counts = { executed: number; writeSteps: number; skipped: number; mocked: number; handled: number; failed: number; issues: Obj[]; free: boolean; coverage?: Obj };
const counts = (): Counts => ({ executed: 0, writeSteps: 0, skipped: 0, mocked: 0, handled: 0, failed: 0, issues: [], free: true });

function controlRequest(op: Control['op'], jobId: unknown): Control | Failure {
    if (typeof jobId !== 'string' || !RUN_ID_RE.test(jobId)) return { error: 'Provide the jobId returned by testJob start.' };
    return { op, jobId };
}

export function testJobRequest(args: unknown, dryRun: boolean): Request | Failure | null {
    if (!isObject(args)) return null;
    const modelSteps = modelPreviewRequest(args);
    if (isObject(modelSteps)) return modelSteps;
    if (args.testJob === undefined && args.jobId === undefined && args.given === undefined) return null;
    if (!dryRun) return { error: 'An isolated test job cannot use dryRun false.' };
    if (args.testJob === 'status' || args.testJob === 'cancel') {
        return controlRequest(args.testJob, args.jobId);
    }
    if (args.testJob !== 'start' || args.jobId !== undefined) return { error: 'Use testJob start, status or cancel.' };
    if (Buffer.byteLength(JSON.stringify(args)) > scopeBodyLimit()) return { error: 'Test input exceeds STUDIO_APP_RUN_BODY_BYTES.' };
    if (args.given !== undefined && !isObject(args.given)) return { error: 'given must group synthetic rows by table.' };
    return { op: 'start', given: args.given ?? null, modelSteps };
}

function resultFlags(row: ActionRunRow | undefined, startingPreview: boolean) {
    const result = isObject(row?.result) ? row.result : null;
    const preview = startingPreview || row?.lockKey === PREVIEW_JOB_LOCK;
    return {
        mocked: Number(result?.mocked ?? 0), free: !preview && result?.free !== false,
        ...(preview ? { mode: 'modelPreview' } : {}), ...(result ? { summary: result } : {}),
    };
}

function statusOf(jobId: string, actionId: string, row?: ActionRunRow, startingPreview = false): JobReport {
    const status = row?.status ?? 'running';
    return {
        jobId, actionId, status: row?.cancelRequested && status === 'running' ? 'cancelling' : status,
        ok: status === 'running' || status === 'success', dryRun: true, steps: [], notes: [], progress: row?.progress ?? {},
        ...resultFlags(row, startingPreview),
        ...(row?.errorCode ? { code: row.errorCode } : {}),
    };
}

function isTestJob(row: ActionRunRow) {
    return row.dryRun && ((row.origin === 'test' && row.lockKey === TEST_JOB_LOCK) ||
        (row.origin === 'mcp' && row.lockKey === PREVIEW_JOB_LOCK));
}

/** The action and the starter must match too. No token, scope, or lock key is accepted as authority. */
export async function inspectTestJob(request: Control, app: App, actionId: string, userId: string, deps: RunDeps): Promise<JobReport | Failure> {
    const { jobId } = request;
    const store = (deps.actionRuns ?? actionRunStore)();
    const row = await store.getRun(app.id, jobId);
    if (!row || !isTestJob(row) ||
        row.viewerUserId !== userId || row.ownerUserId !== userId || row.actionId !== actionId) return { error: 'Test job not found.' };
    if (request.op === 'cancel' && row.status === 'running') {
        if (await store.cancelTestJob(app.id, jobId, userId)) {
            const job = running.get(jobId);
            if (job) job.cancelled = true;
        }
        return statusOf(jobId, actionId, await store.getRun(app.id, jobId) ?? row);
    }
    return statusOf(jobId, actionId, row);
}

function countStep(summary: Counts, e: StepEndEvent) {
    if (e.status === 'ok' && writesRows(e.kind)) summary.writeSteps++;
    if (e.mocked) summary.mocked++;
    if (e.status === 'skipped') summary.skipped++;
    if (e.status !== 'error' && e.status !== 'refused') return;
    if (e.handled) summary.handled++;
    else summary.failed++;
    if (summary.issues.length < 20) summary.issues.push({
        path: e.path, kind: e.kind, iteration: e.iteration, handled: !!e.handled,
        code: e.code && /^[a-z0-9_]{1,60}$/i.test(e.code) ? e.code : 'step_failed',
    });
}

function observe(job: Job, summary: Counts, stopped?: () => string | null): RunOnceOptions['monitor'] {
    return {
        beforeStep: () => readCancel(job),
        start: async (e, executed) => {
            summary.executed = executed;
            job.progress = { ...job.progress, stepIndex: e.ordinal, kind: e.kind, executed, loop: e.loop };
            await writeProgress(job, false);
        },
        end: (e) => countStep(summary, e),
        stop: (w) => stopped?.() ?? stopReason(job, w),
    };
}

async function walkTest(session: TwinSession, job: Job, plan: Plan, summary: Counts): Promise<string | null> {
    const viewer = await session.viewerOf(null);
    if (!viewer) return 'twin_viewer';
    const out = await session.runTest({ given: plan.given, viewer }, async (scene) => {
        if (scene.app.id === plan.target.app.id) throw new Error('Test copy required.');
        const target = { app: scene.app, def: plan.target.def, model: scene.model };
        const opts = { ...plan.opts, monitor: observe(job, summary), twin: { viewer: scene.viewer, originalModel: plan.target.model } };
        const result = await runInTestWorld(() => plan.runOnce(target, opts, plan.deps));
        return { value: result, wrote: true }; // restore on every exit, even with no observed writes
    });
    if (out.value.refusals.length) return 'external_refused';
    if (!out.value.ok) return 'test_failed';
    const { report, executed } = out.value.value;
    summary.executed = executed;
    summary.free = report.free;
    if (report.testIssue) return report.testIssue.code;
    if (report.stopped && report.truncated) return 'run_limit';
    return report.ok ? null : 'step_failed';
}

async function testInTwin(job: Job, plan: Plan, summary: Counts): Promise<string | null> {
    const { app, def, model } = plan.target;
    const opened = await openTwin(app, def, model);
    if ('unavailable' in opened) return 'twin_' + opened.unavailable.code;
    try {
        return await walkTest(opened.session, job, plan, summary);
    } finally { await opened.session.close(); }
}

async function preview(job: Job, plan: Plan, summary: Counts, max: number): Promise<string | null> {
    const session = modelPreview(job, plan.deps, max);
    summary.free = false;
    const monitor = observe(job, summary, session.stopped);
    try {
        const opts = { ...plan.opts, monitor, test: false, dryRun: true, mock: {} };
        const { report, executed } = await plan.runOnce(plan.target, opts, session.deps);
        summary.executed = executed;
        const refused = session.stopped();
        if (refused) return refused;
        if (report.stopped && report.truncated) return 'run_limit';
        return report.ok ? null : 'step_failed';
    } finally { summary.coverage = session.snapshot(); }
}

async function work(job: Job, plan: Plan) {
    const { deps, jobId } = job;
    const store = deps.store();
    const beat = deps.setInterval(() => { store.heartbeat([jobId]).catch(() => {}); }, Math.max(1000, Math.floor(job.limits.staleMs / 3)));
    const summary = counts();
    let code: string | null;
    try {
        await writeProgress(job, true);
        code = plan.modelSteps ? await preview(job, plan, summary, plan.modelSteps) : await testInTwin(job, plan, summary);
    } catch { code = 'test_failed'; }
    finally { deps.clearInterval(beat); }
    const status = job.cancelled ? 'cancelled' : isShuttingDown() ? 'interrupted' : code ? 'error' : 'success';
    job.progress.executed = summary.executed;
    await writeProgress(job, true);
    await store.finishRun(jobId, {
        status, errorCode: status === 'error' ? code : null, stepCount: summary.executed, durationMs: activeMsOf(job),
        result: { ...summary, durationMs: activeMsOf(job) },
    });
    await plan.deps.audit({
        actionId: job.input.actionId, dryRun: true, executed: summary.executed, failed: status !== 'success',
        mocked: summary.mocked, free: summary.free,
        ...(plan.modelSteps ? { modelPreview: true, maxModelSteps: plan.modelSteps, jobId } : {}),
    }, plan.target.app, plan.opts.userId);
}

export async function startTestJob(plan: Plan): Promise<JobReport | Failure> {
    const { app, def, model } = plan.target;
    const { userId, actionId } = plan.opts;
    if (isShuttingDown()) return { error: 'The server is restarting.' };
    if (plan.action.kind !== 'sequence') return { error: 'A background test job needs a sequence.' };
    const deps = withDefaults({ store: plan.deps.actionRuns ?? actionRunStore, now: plan.deps.now, runLog: null, budgetsFor: plan.deps.previewBudgets });
    const limits = deps.limits();
    const jobId = newRunId();
    const definitionVersion = app.definitionVersion ?? null;
    const preview = !!plan.modelSteps;
    const inserted = await deps.store().insertRunningRun({
        id: jobId, appId: app.id, ownerUserId: app.userId, viewerUserId: userId, actionId, origin: preview ? 'mcp' : 'test',
        draft: true, dryRun: true, definitionVersion, lockKey: preview ? PREVIEW_JOB_LOCK : TEST_JOB_LOCK, instanceId: deps.instanceId, staleMs: limits.staleMs, capacity: limits,
    });
    if (!inserted.ok && inserted.limit) return { error: capacityRefusal(inserted.limit, limits).error };
    if (!inserted.ok) return { error: 'Another test job holds this app. Wait for it to finish.' };
    const input = { app, def, model, actionId, viewer: { id: userId }, role: 'owner', isOwner: true, draft: true, definitionVersion, scope: {} };
    const job = newJob(jobId, input, { ...plan.action, recoverable: false }, deps, limits);
    launch(job, (active) => work(active, plan));
    return statusOf(jobId, actionId, undefined, preview);
}
