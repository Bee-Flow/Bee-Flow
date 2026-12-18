/**
 * The MCP host of the shared walker (sequenceWalk.mts) for app_run_action and app_run_tests:
 * the policy per step (mcpRunActionPolicy.decideStep), the ONE place a step reaches the executor
 * (with the send_email re-check and the lazy run-budget charge of a dry run), the mocks, the
 * data-binding reads (runBindings.mts) and the per-step report. mcpRunAction.mts drives it.
 */

import {
    MAX_LOOP_ITERATIONS, MAX_REPORT_STEPS, RECORD_WRITES, type Obj, type RunLimits, type RunScope, type Step,
    decideStep, isObject, limitText, retryAfterSecs, short, testAnswerOf,
} from './mcpRunActionPolicy.mts';
import type { Decision, StepEndEvent, StepEvent, StepResult, WalkHost, WalkState } from './sequenceWalk.mts';
import { BindingRefusal, resolveRunBinding, type ReadData } from './runBindings.mts';
import { defaultMockOf, messagePreview, mockStepResult, type MockHelpers } from './appTests/mockStep.mts';
import { ownAction } from './actionCalls.mts';
import { guardAllows } from './actionExecutor/stepGuard.mts';
import { isLocalAnalysis } from './analytics/values.mts';
import { reportOf, type StepReport } from './mcpRunReport.mts';
import { webSearchOn } from './aiWebSearch.mts';

export type App = { id: string; userId: string; name?: string | null; organizationId?: string | null; definition?: unknown; definitionVersion?: number | null };

export type { RunReport, StepReport, StepStatus, RunOutcome } from './mcpRunReport.mts';

export type RunDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canWrite: (app: App, userId: string) => boolean;
    /** How the caller builds the app: a builder hears the owner-only sentence, not "not found" (./mcpOwnerOnly.mts). */
    roleOf?: (app: App, userId: string) => Promise<'owner' | 'builder' | null>;
    getDataModel: (appId: string, ownerId: string) => Promise<unknown>;
    executeStep: (app: App, model: unknown, step: Step, ctx: Obj) => Promise<StepResult>;
    evaluate: (expr: string, scope: unknown) => unknown;
    buildScope: (ctx: Obj) => unknown;
    /** static / field / formula bindings. */
    resolveBinding: (binding: unknown, ctx: Obj, scope: unknown) => unknown;
    /** record / records / aggregate reads (default stepDataSource.resolveDataBinding). */
    readData?: ReadData;
    takeBudget: (userId: string, now: number) => boolean;
    /** One lazy admission for a bounded round of local code tests. Never used by a standalone action or a model step. */
    takeCodeBudget?: (userId: string, now: number) => boolean;
    takeFreeBudget?: (userId: string, now: number) => boolean;
    /** The interpolated prompt of an ai_generate step (default aiSteps.interpolatePrompt). */
    promptOf?: (step: Step, ctx: Obj) => string;
    mockHelpers?: MockHelpers;
    /** Read-only count for a filter-mode update/delete in a dry run (bulkRecords.previewMatching). */
    previewWrite?: (app: App, model: unknown, step: Step, ctx: Obj) => Promise<Obj>;
    audit: (entry: Obj, app: App, userId: string) => Promise<void>;
    log: { warn: (...a: unknown[]) => void };
    now: () => number;
    limits: () => Partial<RunLimits>;
    /** The run table (a live run of a background action with a lockKey takes its lock); default actionRunStore(). */
    actionRuns?: () => import('../stores/studioAppData/actionRuns.mts').ActionRunStore;
    /** Same per-step admission as a background click for an opted-in model preview. */
    previewBudgets?: import('./backgroundRunParts.mts').RunnerDeps['budgetsFor'];
    /** The run log (runLog/recorder.mts); absent: the run is not logged (defaultDeps sets it). */
    runLog?: () => import('../stores/studioAppData/runLogStore.mts').RunLogStore;
};

export type Deps = RunDeps & Required<Pick<RunDeps, 'readData' | 'takeFreeBudget' | 'promptOf'>>;

/** What every run of one call reads once: the app (as authorised now), its definition and data model. */
export type RunTarget = { app: App; def: Obj; model: unknown };

export type RunOnceOptions = {
    actionId: string; userId: string; dryRun: boolean; scope: RunScope; mock: Obj;
    /** The paid budget was already taken (a live run); a dry run is charged lazily. */
    chargeUpFront: boolean;
    /** Time budget for this run; defaults to the per-run budget. */
    budgetMs?: number;
    /** The tool name in messages. */
    tool?: string;
    /** The run log of this walk (runLog/recorder.mts). */
    recorder?: import('./runLog/recorder.mts').RunRecorder | null;
    /**
     * A saved app test (appTests/): every step follows its `test` answer (componentSpecs/stepMeta.js)
     * instead of the dry-run rules: `mock` without a mock fails with needs_mock, `capture` is
     * recorded in `captured` and never run. Implies dryRun.
     */
    test?: boolean;
    /**
     * A saved test in the app's test twin (goLive/twin.mts): `target.app` is the twin, the steps
     * that write rows run there (their `test` answer is `run`), as `viewer` (the twin's own owner,
     * a persona or the anonymous visitor, never the app's owner), and every write names a person
     * as its origin so the draft's record triggers count as `fired` (triggers/wouldFire.mts).
     * Without it a test never writes: those steps are recorded as `wouldWrite`. In it they run, and
     * are listed in `wouldWrite` all the same, so a check on what an action writes holds in both places.
     */
    twin?: { viewer: Obj };
    /** Detached, isolated tests retain counts and codes only, across all iterations. */
    monitor?: {
        beforeStep: () => Promise<void>; start: (e: StepEvent, executed: number) => Promise<void>;
        end: (e: StepEndEvent) => void; stop: (w: WalkState) => string | null;
    };
};

/** What a saved test recorded instead of doing it: mails, writes (records and files) and other effects. */
export type CaptureList = { count: number; items: Obj[] };
export type Capture = { sent: CaptureList; effects: CaptureList; wouldWrite: CaptureList };
/** Items kept per list; the count goes on. */
export const MAX_CAPTURED = 200;

export function emptyCapture(): Capture {
    return { sent: { count: 0, items: [] }, effects: { count: 0, items: [] }, wouldWrite: { count: 0, items: [] } };
}

export type Run = {
    target: RunTarget; deps: Deps; limits: RunLimits; opts: RunOnceOptions;
    reports: StepReport[]; reportTruncated: boolean; charged: boolean; chargedHere: boolean; wroteRows?: boolean;
    reads: number; mocked: number; current: string; deadline: number; w: WalkState;
    captured?: Capture;
};

/** Who a run acts as: the owner of the target, or in a test twin the test's own viewer. */
function viewerOfRun(run: Run): { id: string; role: unknown; viewer: Obj } {
    const { app } = run.target;
    const twin = run.opts.twin;
    if (twin) return { id: String(twin.viewer.id), role: twin.viewer.role ?? null, viewer: twin.viewer };
    return { id: app.userId, role: 'owner', viewer: { id: app.userId, role: 'owner', organizationId: app.organizationId || null } };
}

function ctxFor(run: Run, w: WalkState): Obj {
    const { app, def } = run.target;
    const who = viewerOfRun(run);
    return {
        viewerId: who.id, actionId: run.opts.actionId, viewerName: null, viewerEmail: null,
        role: who.role, orgId: app.organizationId || null, dryRun: run.opts.dryRun === true,
        formValues: w.form, vars: w.vars, params: w.params,
        ...(w.error ? { error: w.error } : {}),
        // A mocked trigger root (scope.trigger). Outside a twin no writeSource, so nothing a run writes
        // starts a record trigger; in a twin a person writes, and the draft's triggers count as fired.
        ...(w.trigger ? { trigger: w.trigger } : {}),
        ...(run.opts.twin ? { writeSource: { kind: 'user' } } : {}),
        variables: Array.isArray(def.variables) ? def.variables : null,
        aiWebSearch: webSearchOn(def),
        item: w.item, index: w.index, value: w.value,
        viewer: who.viewer,
    };
}

function resolveFor(run: Run, binding: unknown, ctx: Obj, scope: unknown): Promise<unknown> {
    const { app, model } = run.target;
    // In a test twin a data binding reads as the test's viewer (a persona and its role), as the
    // code step does; outside a twin the owner runs, so the owner reads.
    const who = run.opts.twin ? viewerOfRun(run) : null;
    return resolveRunBinding(binding, {
        app, model, ctx, scope, maxRows: MAX_LOOP_ITERATIONS,
        ...(who ? { reader: { viewer: who.viewer, role: who.role === null || who.role === undefined ? null : String(who.role) } } : {}),
        readData: run.deps.readData, resolveBinding: run.deps.resolveBinding,
        where: run.current,
        onNote: (text) => { if (run.w.notes.size < 50) run.w.notes.add(text); },
        onRead: () => {
            run.reads += 1;
            if (run.limits.maxReads && run.reads > run.limits.maxReads) {
                throw new BindingRefusal(`This run read data bindings more than ${run.limits.maxReads} times (${limitText(run.limits, 'maxReads')}).`, 'read_limit');
            }
        },
    });
}

const DATA_KINDS = ['record', 'records', 'aggregate'];

/**
 * What a send_email step WOULD address. Resolved with the executor's own resolver
 * (deps.resolveBinding), not resolveFor: the real step (actionExecutor/emailStep.js) does not
 * read record / records / aggregate bindings, so the preview must not either. Pure.
 */
function wouldSendOf(run: Run, step: Step, ctx: Obj): Obj {
    const scope = run.deps.buildScope(ctx);
    const read = (b: unknown): unknown => {
        if (b === undefined || b === null) return null;
        try { return run.deps.resolveBinding(b, ctx, scope); } catch { return null; }
    };
    if (isObject(step.to) && DATA_KINDS.includes(String(step.to.kind)) && run.w.notes.size < 50) {
        run.w.notes.add(`${run.current}: send_email does not read a ${String(step.to.kind)} binding on \`to\`, so this step would have no recipient. Bind \`to\` to a field, formula or static value.`);
    }
    const to = read(step.to);
    return {
        to: Array.isArray(to) ? to.slice(0, 10).map((v) => short(v, 120)) : short(to, 200),
        subject: short(read(step.subject), 200),
        mode: step.mode === 'draft' ? 'draft' : 'send',
    };
}

/** The values and record id a record write WOULD use (only the parts the step sets). Pure. */
function wouldWriteOf(run: Run, step: Step, ctx: Obj): Obj {
    const scope = run.deps.buildScope(ctx);
    const read = (b: unknown): unknown => { try { return run.deps.resolveBinding(b, ctx, scope); } catch { return null; } };
    const out: Obj = {};
    if (isObject(step.values) && Object.keys(step.values).length) {
        const values: Obj = {};
        for (const [col, b] of Object.entries(step.values).slice(0, 200)) values[col] = read(b);
        out.values = values;
    }
    if (step.recordId !== undefined) out.recordId = read(step.recordId);
    return out;
}

/** wouldWrite of a record write; a filter-mode one also says how many rows it would change (read only). */
async function wouldWriteFor(run: Run, step: Step, ctx: Obj): Promise<Obj> {
    const out = wouldWriteOf(run, step, ctx);
    if (step.filter === undefined || step.filter === null || !run.deps.previewWrite) return out;
    try {
        const preview = await run.deps.previewWrite(run.target.app, run.target.model, step, ctx);
        return { ...out, ...preview };
    } catch {
        return out;
    }
}

/** A writeTo with replaceWhere: the dry run does not apply it (the AI step runs without its writeTo). */
function noteReplaceWhere(run: Run, step: Step): void {
    const w = isObject(step.writeTo) ? step.writeTo : null;
    if (w && w.replaceWhere !== undefined && w.replaceWhere !== null && run.w.notes.size < 50) {
        run.w.notes.add(`${run.current}: writeTo.replaceWhere not applied in this run (the step runs without its writeTo).`);
    }
}

/** Steps that make a file: recorded as wouldWrite in a test, like a record write. */
const FILE_KINDS: readonly string[] = ['generate_file', 'fill_document', 'generate_presentation', 'redact_pdf', 'file_intake', 'generate_document', 'copy_document'];

function captureInto(list: CaptureList, item: Obj): void {
    list.count += 1;
    if (list.items.length < MAX_CAPTURED) list.items.push(item);
}

/** What a write step writes, as `wouldWrite` lists it: its table, the values it sets, a transaction's steps. */
async function writeItem(run: Run, step: Step, f: StepEvent, ctx: Obj): Promise<Obj> {
    const kind = String(step.kind);
    const children = kind === 'transaction' && Array.isArray(step.steps) ? step.steps : null;
    return {
        path: f.path, kind, tableId: short(step.tableId),
        ...(RECORD_WRITES.includes(kind) ? await wouldWriteFor(run, step, ctx) : {}),
        ...(children ? { steps: children.slice(0, 50).map((c) => ({ kind: isObject(c) ? short(c.kind, 40) : null, tableId: isObject(c) ? short(c.tableId) : null })) } : {}),
    };
}

/** A `capture` step in a saved test: what it would send, write or start is recorded; it never runs. */
async function captureStep(run: Run, step: Step, f: StepEvent, ctx: Obj): Promise<Decision> {
    const kind = String(step.kind);
    const captured = run.captured ?? (run.captured = emptyCapture());
    if (kind === 'send_email') {
        const item = { path: f.path, ...wouldSendOf(run, step, ctx) };
        captureInto(captured.sent, item);
        return { run: false, status: 'skipped', reason: 'test: recorded in sent, never sent', code: 'skip_test_send', result: { wouldSend: item } };
    }
    if (kind === 'send_view') {
        // A delivery of a report: recorded with the number of people it names, never sent and never read for anyone.
        const named = Array.isArray(step.recipients) ? step.recipients.length : 0;
        const item = { path: f.path, kind, recipients: named, ...(typeof step.screenId === 'string' ? { screenId: short(step.screenId, 80) } : {}), content: step.content === 'threshold' ? 'threshold' : 'screen' };
        captureInto(captured.sent, item);
        return { run: false, status: 'skipped', reason: 'test: recorded in sent, never sent', code: 'skip_test_send', result: { wouldSend: item } };
    }
    if (RECORD_WRITES.includes(kind) || FILE_KINDS.includes(kind) || kind === 'transaction') {
        const item = await writeItem(run, step, f, ctx);
        captureInto(captured.wouldWrite, item);
        return { run: false, status: 'skipped', reason: 'test: recorded in wouldWrite, nothing written', code: 'skip_test_write', result: { wouldWrite: item } };
    }
    const item: Obj = { path: f.path, kind, ...(typeof step.automationId === 'string' ? { automationId: step.automationId } : {}) };
    captureInto(captured.effects, item);
    return { run: false, status: 'skipped', reason: `test: recorded in effects; ${kind} is never run by a test`, code: 'skip_test_effect', result: { effect: item } };
}

/** A step that writes rows of the app: it runs in a test twin only, and is recorded anywhere else. */
export const writesRows = (kind: unknown): boolean => RECORD_WRITES.includes(String(kind)) || kind === 'transaction';

/** The decision of a saved test: the step's `test` answer, never the dry-run rules. */
async function decideTest(run: Run, step: Step, f: StepEvent, ctx: Obj): Promise<Decision> {
    const answer = testAnswerOf(step.kind);
    if (answer === 'skip') return decideStep(step, true, f.loop !== null);
    if (answer === 'capture' || (writesRows(step.kind) && !run.opts.twin)) return captureStep(run, step, f, ctx);
    // In the twin a write runs, and is listed all the same: `wouldWrite` counts the writes of the run wherever it ran.
    if (writesRows(step.kind)) captureInto((run.captured ??= emptyCapture()).wouldWrite, await writeItem(run, step, f, ctx));
    // run (the code sandbox) and mock (the walker asks mockFor first; executeFor refuses an unmocked one).
    if (step.writeTo === undefined) return { run: true, step };
    const { writeTo: _dropped, ...rest } = step;
    return { run: true, step: rest, note: 'test: writeTo not applied, no rows written' };
}

function needsMock(f: StepEvent): StepResult {
    return {
        ok: false, code: 'needs_mock', retryable: false,
        error: `${f.path} (${f.kind}) needs a mocked answer: a test never reaches outside Bee Flow. Add mock["${f.path}"] to the test.`,
    };
}

function rateLimitedStep(run: Run, f: StepEvent): StepResult {
    const { limits, opts } = run;
    const wait = retryAfterSecs(opts.userId, run.deps.now());
    const why = f.kind === 'code'
        ? 'is local code. Wait for the next run window and try again.'
        : 'is not mocked and would call the model; mock it to run for free.';
    return {
        ok: false, code: 'rate_limited', retryable: false,
        error: `Too many ${opts.tool || 'app_run_action'} calls (limit ${limits.perMinute} per minute per user, ${limitText(limits, 'perMinute')}). Retry after ${wait} s. ${f.path} (${f.kind}) ${why}`,
    };
}

async function executeAnalysis(run: Run, step: Step, f: StepEvent, w: WalkState): Promise<StepResult> {
    // This read is charged to the normal per-call read budget, never to the model.
    if (f.loop !== null) return { ok: false, code: 'analysis_loop', error: 'Run one analysis over the selection outside the loop.', retryable: false };
    if (run.limits.maxReads && run.reads >= run.limits.maxReads) {
        return { ok: false, code: 'read_limit', error: 'The run reached its read limit.', retryable: false };
    }
    run.reads++;
    return run.deps.executeStep(run.target.app, run.target.model, step, { ...ctxFor(run, w), analysisMcp: true });
}

function forbiddenMail(step: Step, f: StepEvent, dryRun: boolean | undefined) {
    return step.kind === 'send_email' && (dryRun || f.loop !== null || step.mode !== 'draft');
}

/**
 * Local code is bounded by the test round, each walk and each sandbox.
 * Charge its first execution once per round, including a refusal. A fully
 * mocked round remains free. Never cache across separate MCP calls.
 */
export function withRoundBudget(run: RunDeps, userId: string): RunDeps {
    let admitted: boolean | undefined;
    return { ...run, takeCodeBudget: () => (admitted ??= run.takeBudget(userId, run.now())) };
}

function admitRun(run: Run, step: Step, userId: string): boolean {
    const take = run.opts.test && step.kind === 'code' ? run.deps.takeCodeBudget ?? run.deps.takeBudget : run.deps.takeBudget;
    return take(userId, run.deps.now());
}

async function executeFor(run: Run, step: Step, f: StepEvent, w: WalkState): Promise<StepResult> {
    const { dryRun, userId } = run.opts;
    // A saved test runs only what its `test` answer lets it: an unmocked `mock` step never reaches the executor.
    if (run.opts.test && testAnswerOf(step.kind) !== 'run') return needsMock(f);
    // And it writes rows in a test twin only, whatever decided before.
    if (run.opts.test && writesRows(step.kind) && !run.opts.twin) {
        return { ok: false, code: 'not_in_twin', retryable: false, error: `${f.path} (${f.kind}) writes rows: a test writes only in the test copy of the app.` };
    }
    if (forbiddenMail(step, f, dryRun)) {
        return { ok: false, error: 'send_email is not allowed here', retryable: false };
    }
    if (isLocalAnalysis(step.kind)) return executeAnalysis(run, step, f, w);
    const twinWrite = Boolean(run.opts.twin) && writesRows(step.kind);
    if (twinWrite) run.wroteRows = true;
    // A write in the test twin costs nothing (no model, nothing outside): it takes no paid run.
    if (!run.charged && !twinWrite) {
        if (!admitRun(run, step, userId)) return rateLimitedStep(run, f);
        run.charged = true;
        run.chargedHere = true;
    }
    return run.deps.executeStep(run.target.app, run.target.model, step, ctxFor(run, w));
}

export function hostFor(run: Run): WalkHost {
    const { deps, opts } = run;
    return {
        async decide(step, f, w) {
            const kind = String(step.kind);
            const ctx = ctxFor(run, w);
            // since 3: a guard the server would check first (actionExecutor/stepGuard.mts). False: reported as skipped, never simulated or run.
            if (step.guard !== undefined && !guardAllows(step, deps.buildScope(ctx))) return { run: false, status: 'skipped', reason: 'guard: its formula is false here, so the server skips this step', code: 'skip_guard' };
            if ((opts.test || opts.dryRun) && messagePreview(step)) return Object.hasOwn(opts.mock, f.path)
                ? { run: true, step }
                : { run: false, status: 'skipped', reason: 'Supply a mock to preview a message in a test.', code: 'skip_message_preview' };
            if (opts.test) return decideTest(run, step, f, ctx);
            const wouldSend = kind === 'send_email' ? wouldSendOf(run, step, ctx) : undefined;
            const wouldWrite = opts.dryRun && RECORD_WRITES.includes(kind) ? await wouldWriteFor(run, step, ctx) : undefined;
            if (opts.dryRun) noteReplaceWhere(run, step);
            return decideStep(step, opts.dryRun, f.loop !== null, wouldSend, wouldWrite);
        },
        execute: (step, f, w) => executeFor(run, step, f, w),
        // A step that waits for a person always has a mocked answer here: a test run never asks anybody (await_approval: approved).
        mockFor: (path, step) => (Object.hasOwn(opts.mock, path) ? { value: opts.mock[path] } : defaultMockOf(step)),
        mocked(step, value, ctx, attempt) {
            run.mocked += 1;
            const prompt = step.kind === 'ai_generate' ? deps.promptOf(step, ctx) : undefined;
            return mockStepResult(step, value, { prompt, attempt, ...(deps.mockHelpers ? { helpers: deps.mockHelpers } : {}) });
        },
        resolve: (binding, ctx, scope) => resolveFor(run, binding, ctx, scope),
        // call_action: an own action of the draft the run read (never a prototype key).
        resolveCallee: (id) => ownAction(run.target.def.actions, id),
        evaluate: (expr, scope) => deps.evaluate(expr, scope),
        buildScope: (ctx) => deps.buildScope(ctx),
        ctxFor: (w) => ctxFor(run, w),
        promptOf: (step, ctx) => (step.kind === 'ai_generate' ? deps.promptOf(step, ctx) : undefined),
        ...(opts.monitor ? { beforeStep: opts.monitor.beforeStep } : {}),
        onStepStart: (e) => { run.current = e.path; return opts.monitor?.start(e, run.w.executed); },
        onStepEnd: (e) => {
            if (opts.monitor) { opts.monitor.end(e); return; }
            if (run.reports.length >= MAX_REPORT_STEPS) { run.reportTruncated = true; return; }
            run.reports.push(reportOf(e));
        },
        shouldStop: (w) => {
            if (opts.monitor) return opts.monitor.stop(w);
            if (run.deadline && deps.now() > run.deadline) return 'time budget used up';
            if (run.limits.maxExecuted && w.executed >= run.limits.maxExecuted) return `step limit of ${run.limits.maxExecuted} executed steps reached (${limitText(run.limits, 'maxExecuted')})`;
            return null;
        },
        sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
        now: () => deps.now(),
        // A dry run reads top to bottom: the branches of a parallel step run one after another.
        ...(opts.dryRun ? { sequentialBranches: 'dryRun: the branches of this parallel step ran one after another; a real run starts them side by side.' } : {}),
    };
}
