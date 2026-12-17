/**
 * The parts of backgroundRun.mts that hold no run state: its types, the injected dependencies
 * and their defaults, the job view the browser reads, and the small pure helpers.
 */

import { createRequire } from 'node:module';
import type { Obj, Step, StepResult } from './sequenceWalk.mts';
import type { ReadData } from './runBindings.mts';
import { backgroundLimits } from './backgroundRunPolicy.mts';
import type { BackgroundLimits } from './backgroundRunPolicy.mts';
import type { ActionRunRow, ActionRunStore } from '../stores/studioAppData/actionRuns.mts';
import type { RunLogStore } from '../stores/studioAppData/runLogStore.mts';
import type { StepBudget } from './stepBudget.mts';
import type { ResumeContext, RunMeta } from './backgroundRunIdentity.mts';

const nodeRequire = createRequire(import.meta.url);
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type App = { id: string; userId: string; name?: string | null; organizationId?: string | null };
export type Viewer = { id: string; name?: string | null; email?: string | null; organizationId?: string | null };
export type RunScopeInput = {
    formValues?: Obj; vars?: Obj; item?: unknown; index?: number; value?: unknown;
    /** What started an unattended run, as the `trigger` scope root: `{ kind, <kind>: { … } }` (triggers/triggerScope.mts). */
    trigger?: Obj;
};

export type StartInput = {
    app: App; def: Obj; model: unknown; actionId: string; viewer: Viewer; role: string | null; isOwner: boolean;
    draft: boolean; definitionVersion: number | null; scope: RunScopeInput;
    /**
     * A run nobody started by hand (a trigger): the viewer is the app owner and there is no page.
     * The host then refuses, step by step, every kind that may not run unattended
     * (triggers/unattendedPolicy.mts); `refusedKinds` are the ones the trigger's kind adds, and
     * the ones the chain the run is in adds (triggers/recordTriggerRule.mts rule 6). `start`: how
     * the run's own trigger starts a chain, when a stranger or a call from outside can start it.
     */
    unattended?: { refusedKinds: readonly string[]; start?: 'public' | 'webhook' };
};

export type RunnerDeps = {
    store: () => ActionRunStore;
    /** The run log's step rows on the job row; null: not logged (a test that injects its own store). */
    runLog: (() => RunLogStore) | null;
    executeStep: (app: App, model: unknown, step: Step, ctx: Obj) => Promise<StepResult>;
    evaluate: (expr: string, scope: unknown) => unknown;
    buildScope: (ctx: Obj) => unknown;
    resolveBinding: (binding: unknown, ctx: Obj, scope: unknown) => unknown;
    readData?: ReadData;
    budgetsFor: (kind: string, step?: Step) => StepBudget[];
    heavyKinds: readonly string[];
    stepDocumentContext: (step: Step, def: Obj, role: string | null) => Obj;
    logUsage: (entry: Obj) => Promise<unknown>;
    log: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    limits: () => BackgroundLimits;
    instanceId: string;
    /**
     * Who and what a paused run continues as, read fresh from the database (backgroundRunIdentity.mts):
     * the app, the definition, the starter and their role today, or why the run may not go on.
     */
    loadResumeContext: (row: ActionRunRow, meta: RunMeta) => Promise<ResumeContext>;
    /**
     * What a wait for something else needs from outside the run (approvalWaits.mts): settle a due
     * wait (an approval that was decided, or has to be closed), release the request of a run that
     * will not wait. Null: no such waits (a test that injects its own store and leaves this out).
     */
    waits: WaitHandlers | null;
    /** Timers for the heartbeat (fake in tests). */
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (handle: unknown) => void;
};

export type WaitHandlers = {
    /** The wake job reached a run waiting for (kind, ref): true when this continued it, false leaves it to the timer. */
    settle: (row: ActionRunRow) => Promise<boolean>;
    /** The run of `appId` will not wait for (kind, ref) after all: withdraw what it asked. */
    release: (appId: string, waitKind: unknown, waitRef: unknown, reason: string) => Promise<boolean>;
};

export type StartResult =
    | { ok: true; jobId: string }
    | { ok: false; status: number; code: string; error: string; jobId?: string };

export type JobView = {
    jobId: string; actionId: string; status: string;
    progress: {
        stepIndex: number | null; kind: string | null; executed: number; message: string | null; loop: { index: number; count: number } | null; waiting: string | null;
        /** A run on hold for an approval: who decides (await_approval). */
        waitingFor?: Obj;
        /** Aggregate source counters for a detached model preview. */
        coverage?: Obj;
        retryAt?: number;
        /** What the running AI step does now: searching a table, or writing its answer (aiTableLookup.mts). */
        activity?: AiActivity | null;
    };
    result?: unknown; vars?: Obj; effects?: unknown[];
    error: string | null; errorStep: Obj | null; startedAt: string | null; finishedAt: string | null; durationMs: number | null;
    /** A run on hold only: when the server continues it by itself (null: when something resumes it) and what it waits for. */
    wakeAt?: string | null; waitKind?: string | null;
};

/** An AI step's activity as the browser reads it: `search` with the table and the words, or `answer`. */
export type AiActivity = { kind: 'search'; table: string; words: string } | { kind: 'answer' };

const ACTIVITY_TEXT_MAX = 120;

/** The activity a run row holds, checked and cut short; null for anything else. */
export function aiActivityView(raw: unknown): AiActivity | null {
    if (!isObject(raw)) return null;
    if (raw.kind === 'answer') return { kind: 'answer' };
    if (raw.kind !== 'search') return null;
    const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, ACTIVITY_TEXT_MAX) : '');
    return { kind: 'search', table: text(raw.table), words: text(raw.words) };
}

/**
 * An AI step's activity into a run's progress (`progress.activity`); `write` saves the progress.
 * The writes are chained and each saves the latest state, so an older one never lands last.
 */
export function activityWriter(job: { progress: JobView['progress'] }, write: () => Promise<void>): (a: AiActivity) => void {
    let chain: Promise<void> = Promise.resolve();
    return (a) => {
        job.progress.activity = aiActivityView(a);
        chain = chain.then(write, write);
    };
}

function minutesAgo(iso: string | null, now: number): number {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60_000)) : 0;
}

export function lockedMessage(holder: ActionRunRow | null, now: number): string {
    const ago = holder ? minutesAgo(holder.startedAt, now) : 0;
    const when = ago < 1 ? 'less than a minute ago' : `${ago} min ago`;
    return `This is already running for the same item (started ${when}). Wait until it finishes.`;
}

export function writtenVars(before: Obj, after: Obj): Obj {
    const out: Obj = {};
    for (const [k, v] of Object.entries(after)) if (!Object.hasOwn(before, k) || before[k] !== v) out[k] = v;
    return out;
}

export function trimToBytes(value: unknown, max: number): unknown {
    if (value === undefined) return null;
    if (!max) return value ?? null;
    let size = 0;
    try { size = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8'); } catch { return { _resultTooLarge: true }; }
    return size > max ? { _resultTooLarge: true } : (value ?? null);
}

/** A run row as the browser reads it (additive contract). */
export function toJobView(row: ActionRunRow): JobView {
    const p = row.progress || {};
    const loop = isObject(p.loop) && typeof p.loop.index === 'number' && typeof p.loop.count === 'number' && p.loop.count > 0 ? { index: p.loop.index, count: p.loop.count } : null;
    return {
        jobId: row.id, actionId: row.actionId, status: row.status,
        progress: {
            stepIndex: typeof p.stepIndex === 'number' ? p.stepIndex : null,
            kind: typeof p.kind === 'string' ? p.kind : null,
            executed: typeof p.executed === 'number' ? p.executed : 0,
            message: typeof p.message === 'string' ? p.message : null,
            ...(row.status === 'running' && p.waiting === 'budget' && typeof p.retryAt === 'number' ? { retryAt: p.retryAt } : {}),
            loop, waiting: typeof p.waiting === 'string' ? p.waiting : null,
            ...(row.status === 'running' && aiActivityView(p.activity) ? { activity: aiActivityView(p.activity) } : {}),
            ...(row.status === 'paused' && isObject(p.waitingFor) ? { waitingFor: p.waitingFor } : {}),
        },
        ...(row.status === 'success' ? { result: row.result ?? null } : {}),
        ...(row.vars ? { vars: row.vars } : {}),
        ...(row.effects ? { effects: row.effects } : {}),
        ...(row.status === 'paused' ? { wakeAt: row.wakeAt, waitKind: row.waitKind } : {}),
        error: row.error, errorStep: row.errorStep, startedAt: row.startedAt, finishedAt: row.endedAt, durationMs: row.durationMs,
    };
}

/** The waits for an approval (approvalWaits.mts), required when first used. */
function defaultWaits(): WaitHandlers {
    const waits = () => nodeRequire('./approvalWaits.mts') as {
        settleDueWait: (row: ActionRunRow) => Promise<boolean>;
        releaseWait: WaitHandlers['release'];
    };
    return {
        settle: (row) => waits().settleDueWait(row),
        release: (appId, waitKind, waitRef, reason) => waits().releaseWait(appId, waitKind, waitRef, reason),
    };
}

export function withDefaults(given: Partial<RunnerDeps>): RunnerDeps {
    return {
        store: given.store ?? (() => (nodeRequire('../stores/studioAppData/actionRuns.mts') as { actionRunStore: () => ActionRunStore }).actionRunStore()),
        runLog: given.runLog !== undefined ? given.runLog
            : (given.store ? null : () => (nodeRequire('../stores/studioAppData/runLogStore.mts') as { runLogStore: () => RunLogStore }).runLogStore()),
        executeStep: given.executeStep ?? ((app, model, step, ctx) => nodeRequire('./actionExecutor').executeDataStep(app, model, step, ctx)),
        evaluate: given.evaluate ?? ((expr, scope) => nodeRequire('../shared/expr/index.mjs').tryEvaluate(expr, scope)?.value),
        buildScope: given.buildScope ?? ((ctx) => nodeRequire('./actionExecutor/shared').buildServerScope(ctx)),
        resolveBinding: given.resolveBinding ?? ((binding, ctx, scope) => nodeRequire('./actionExecutor/shared').resolveBinding(binding, ctx, scope)),
        readData: given.readData,
        budgetsFor: given.budgetsFor ?? ((kind, step) => (nodeRequire('./stepBudget.mts') as { limitersForStepDef: (s: unknown) => StepBudget[] }).limitersForStepDef(step ?? { kind })),
        heavyKinds: given.heavyKinds ?? (nodeRequire('./stepBudget.mts') as { HEAVY_STEP_KINDS: readonly string[] }).HEAVY_STEP_KINDS,
        stepDocumentContext: given.stepDocumentContext ?? ((step, def, role) => nodeRequire('./runGateRules').stepDocumentContext(step, def, role)),
        logUsage: given.logUsage ?? ((entry) => nodeRequire('../stores/usageStore').logUsage(entry)),
        log: given.log ?? nodeRequire('../telemetry/log'),
        now: given.now ?? (() => Date.now()),
        sleep: given.sleep ?? ((ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); })),
        limits: given.limits ?? (() => backgroundLimits()),
        // A run a trigger started continues as the app owner (triggers/unattendedIdentity.mts); every other run as its starter.
        loadResumeContext: given.loadResumeContext
            ?? ((row, meta) => (row.origin === 'trigger'
                ? (nodeRequire('./triggers/unattendedIdentity.mts') as { loadUnattendedResumeContext: RunnerDeps['loadResumeContext'] }).loadUnattendedResumeContext(row, meta)
                : (nodeRequire('./backgroundRunIdentity.mts') as { loadResumeContext: RunnerDeps['loadResumeContext'] }).loadResumeContext(row, meta))),
        instanceId: given.instanceId ?? `${process.pid}`,
        waits: given.waits !== undefined ? given.waits : (given.store ? null : defaultWaits()),
        setInterval: given.setInterval ?? ((fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return t; }),
        clearInterval: given.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>)),
    };
}
