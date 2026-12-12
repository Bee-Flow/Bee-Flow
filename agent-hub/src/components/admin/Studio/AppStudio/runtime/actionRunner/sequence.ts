/**
 * The v2 sequence coordinator: walks a { kind:'sequence', steps } action step
 * by step. Server kinds go through ./serverSteps, client kinds through
 * ./clientSteps, and condition/switch/loop recurse here against the live
 * scope.
 *
 * Error handling (stepFlow.mjs owns the shapes): a server step with `retry`
 * is tried again while the server says retrying can help (never after a
 * deadline abort or a network error: the outcome is unknown). A failing step
 * with `onError: { steps, stop? }` runs those steps with `error` in scope and
 * the sequence CONTINUES (`stop: true`, and the legacy array form, end it
 * quietly); no toast, the run settles as a success. Without a handler the
 * failure aborts the sequence as before.
 *
 * The control kinds of the step registry (return, break, continue, while,
 * raise_error, try, parallel) live in ./controlFlow and ./parallelStep; a return, break or continue travels
 * through execSteps as a signal, never as a failure.
 */
import { tryEvaluate } from '@shared/expr/engine.mjs';
import { clampErrorScope, errorHandlerOf, retryPlanOf } from '@shared/appDefinition/stepFlow.mjs';
import { buildScope } from '../RuntimeContext';
import { runClientStep } from './clientSteps';
import type { ClientStepEnv, LiveBag } from './clientSteps';
import {
    CANCELLED, SEQ_ABORT, SERVER_STEP_KINDS, buildStepIndexMap, caseMatches, failureMessage,
    mergeAppEffects, normalizeSequence, sequenceHasServerStep, showToast, sleep,
} from './core';
import type { ActionEntry, RunOpts, RunStep, RunnableAction } from './core';
import type { RunnerContext } from './runnerContext';
import { StepFailure, dispatchBrowseStep, dispatchServerStep } from './serverSteps';
import { stepScopeBody } from './scopeVars';
import type { ErrorScope, SeqState } from './serverSteps';
import { runCallStep } from './callStep';
import { isFlowSignal, noteFailure, runActionSteps, runFlowStep, runLoop } from './controlFlow';
import { refuseInBranch } from './parallelStep';
import { usesRegistryKind } from './stepWalk';
import { newRunTrack, reportRunEnd } from './runEnd';

interface SeqEnv extends ClientStepEnv {
    actionId: string;
    indexMap: Map<RunStep, number>;
    hasServer: boolean;
    /** call_action: the actions on the chain, root first. */
    callChain: string[];
    /** An action on the chain holds a step kind of the registry: server steps are posted with their kind. */
    echoKind?: boolean;
    /** Inside the steps of a loop or while of the same action (./controlFlow). */
    breakable?: boolean;
    /** Under a branch of a parallel step (./parallelStep). */
    parallel?: 'branch' | 'called';
}

/** The `kind` a server step is posted with: only where the server asks for it (stepWalk.usesRegistryKind). */
const echoedKind = (env: SeqEnv, step: RunStep): string | undefined => (env.echoKind ? String(step.kind) : undefined);

// The FULL bag resolveBinding takes ({ actionState, dataState, scope }) —
// identical to the one the renderer builds. A scope-only bag makes every
// record/records/dataset/connector/actionResult source resolve to
// undefined (a loop over a table would run zero iterations).
function makeLiveBag(ctx: RunnerContext, actionId: string): LiveBag {
    return (st) => {
        const live = ctx.live.current;
        const merged = { ...live.actionState };
        if (st.lastResult !== undefined) {
            merged[actionId] = { status: 'running', result: st.lastResult, error: null };
        }
        const data = live.dataState || {};
        const scope = buildScope({
            actionState: merged,
            dataState: data,
            form: st.formValues || {},
            // `forms` and `screen` are in every scope the RENDERER
            // builds, so a formula that reads screen.params.<name> —
            // which is how every template passes a record id to a detail
            // screen — worked in a binding and resolved to undefined in
            // the step that acted on it.
            forms: live.forms || {},
            screen: live.screen || {},
            vars: st.vars || {},
            item: st.item,
            index: st.index,
            value: st.value,
            params: st.params || {},
            error: (st.errorScope as Record<string, unknown> | null | undefined) || null,
            currentUser: live.currentUser || null,
            // What components show right now (ui.tabs / ui.modals / ui.selection), read fresh per step.
            ui: live.readUi ? live.readUi() : undefined,
        });
        // Derived variables (schema 3) follow what the steps before this one wrote.
        if (live.deriveVars) scope.vars = live.deriveVars(scope);
        return { actionState: merged, dataState: data, scope };
    };
}

/** Threads a server step's result into lastResult, resultVar and the control's spinner. */
function recordServerResult(env: SeqEnv, step: RunStep, st: SeqState, result: unknown): void {
    st.lastResult = result;
    // A transaction hands back the resultVars of its children: later steps read them as vars.<name>.
    if (step.kind === 'transaction' && result && typeof result === 'object') {
        const named = (result as { vars?: unknown }).vars;
        if (named && typeof named === 'object' && !Array.isArray(named)) {
            for (const [name, value] of Object.entries(named)) {
                st.vars = { ...st.vars, [name]: value };
                env.ctx.setVar(name, value);
            }
        }
    }
    if (typeof step.resultVar === 'string' && step.resultVar) {
        st.vars = { ...st.vars, [step.resultVar]: result };
        env.ctx.setVar(step.resultVar, result); // persist beyond this sequence
    }
    if (env.hasServer) env.ctx.setEntry(env.actionId, { status: 'running', result, error: null });
}

/**
 * One server step, tried again per its `retry` while the server says it can
 * help. Each attempt is its own POST (charged by the step limiters). The
 * failure that ends it carries the attempts made and the step's kind.
 */
async function dispatchWithRetry(env: SeqEnv, step: RunStep, st: SeqState): Promise<unknown> {
    const plan = retryPlanOf(step);
    for (let attempt = 1; ; attempt++) {
        try {
            return await dispatchServerStep(env.ctx, env.indexMap.get(step), st, echoedKind(env, step), stepScopeBody(env.ctx, step, st));
        } catch (e) {
            const again = e instanceof StepFailure && e.retryable && attempt <= plan.times;
            if (e instanceof StepFailure) {
                e.attempts = attempt;
                e.stepKind = e.stepKind || String(step.kind);
            }
            if (!again) throw e;
            if (plan.delayMs > 0) await sleep(plan.delayMs);
            if (!env.ctx.alive.current) throw CANCELLED;
        }
    }
}

async function runServerStep(env: SeqEnv, step: RunStep, st: SeqState): Promise<void> {
    const result = await dispatchWithRetry(env, step, st);
    if (result && typeof result === 'object') {
        const effects = result as { _appEffects?: unknown; _appEffectsUnknown?: unknown };
        // A run_automation STEP carries the automation's return the same
        // way the bare v1 action does. Held until the sequence is done
        // rather than applied here: navigating away halfway would abort
        // the steps that still had to run.
        if (effects._appEffects) st.appEffects = mergeAppEffects(st.appEffects, effects._appEffects);
        // See applyEffects: unreadable is not the same as empty. One step
        // that could not read it colours the whole sequence, because that
        // step's instructions really are gone.
        if (effects._appEffectsUnknown) st.effectsUnknown = true;
    }
    recordServerResult(env, step, st, result);
}

type SwitchCase = { value?: unknown; whenExpr?: unknown };

// A case with a `value` matches what the switch formula gave; a case with only a `whenExpr` formula (since 3)
// matches when that formula is true. `value` wins when a case has both.
function caseHits(c: SwitchCase, switched: unknown, scope: unknown): boolean {
    if (c.value !== undefined || typeof c.whenExpr !== 'string' || !c.whenExpr) return caseMatches(c.value, switched);
    return !!tryEvaluate(c.whenExpr, scope).value;
}

async function runControlStep(env: SeqEnv, step: RunStep, st: SeqState): Promise<void> {
    switch (step.kind) {
        case 'condition': {
            const { value } = tryEvaluate(step.expr, env.liveBag(st).scope);
            await execSteps(env, value ? step.then : step.else, st);
            return;
        }
        case 'switch': {
            const { value } = tryEvaluate(step.expr, env.liveBag(st).scope);
            const cases: unknown[] = Array.isArray(step.cases) ? step.cases : [];
            const scope = env.liveBag(st).scope;
            const hit = cases.find((c) => c && caseHits(c as SwitchCase, value, scope)) as { steps?: unknown } | undefined;
            await execSteps(env, hit ? hit.steps : step.default, st);
            return;
        }
        case 'loop':
            await runLoop(env, step, st, execSteps);
            return;
        default:
            return;
    }
}

async function execStep(env: SeqEnv, step: RunStep | null | undefined, st: SeqState): Promise<void> {
    if (!step || typeof step.kind !== 'string') return;
    refuseInBranch(env, step);
    // ai_browse is a SERVER kind but streams — it takes the dedicated
    // SSE path, not the plain JSON /step dispatch below.
    if (step.kind === 'ai_browse') {
        recordServerResult(env, step, st, await dispatchBrowseStep(env.ctx, env.indexMap.get(step), st, echoedKind(env, step), stepScopeBody(env.ctx, step, st)));
        return;
    }
    // Server kinds are dispatched from the SET, not from a hand-written
    // case list. The list-and-set used to be maintained separately and
    // drifted (send_email), which turns a step into a silent no-op
    // instead of an error. Driving both off one value makes that class
    // of bug unrepresentable.
    if (SERVER_STEP_KINDS.has(step.kind)) {
        await runServerStep(env, step, st);
        return;
    }
    // Another action as a subroutine (./callStep): its steps run through this coordinator.
    if (step.kind === 'call_action') {
        await runCallStep(env, step, st, execAction, recordServerResult);
        return;
    }
    if (await runFlowStep(env, step, st, execSteps)) return;
    if (await runClientStep(env, step, st)) return;
    await runControlStep(env, step, st);
}

/** The `error` scope for a handler of `step`'s failure `e`. */
function errorScopeFor(env: SeqEnv, step: RunStep, e: unknown): ErrorScope {
    const failure = e instanceof StepFailure ? e : null;
    return clampErrorScope({
        message: failureMessage(e, env.ctx.tr),
        step: failure?.stepKind || String(step.kind),
        code: failure?.code ?? null,
        attempts: failure?.attempts ?? 1,
        stepIndex: env.indexMap.get(step),
    }) as ErrorScope;
}

/**
 * A step failed. With an onError handler: run it with `error` in scope, then
 * continue (or end quietly with `stop`). Without one: record the reason and
 * rethrow, as before. A failure inside the handler propagates like any other.
 */
async function handleStepFailure(env: SeqEnv, step: RunStep | null | undefined, e: unknown, st: SeqState): Promise<void> {
    const handler = errorHandlerOf(step);
    if (!step || !handler) {
        st.error = failureMessage(e, env.ctx.tr);
        if (step) noteFailure(e, step, env.indexMap);
        throw e;
    }
    const saved = st.errorScope;
    st.errorScope = errorScopeFor(env, step, e);
    st.error = null;
    if (st.run) st.run.handled = true;
    try {
        await execSteps(env, handler.steps, st);
    } finally {
        st.errorScope = saved;
    }
    if (handler.stop) throw SEQ_ABORT;
}

async function execSteps(env: SeqEnv, list: unknown, st: SeqState): Promise<void> {
    for (const raw of (Array.isArray(list) ? list : [])) {
        const step = raw as RunStep | null | undefined;
        if (!env.ctx.alive.current) throw CANCELLED;
        try {
            await execStep(env, step, st);
        } catch (e) {
            if (e === SEQ_ABORT || e === CANCELLED || isFlowSignal(e)) throw e;
            await handleStepFailure(env, step, e, st);
        }
    }
}

/** The steps of a called action: a return inside ends that action, and the caller goes on. */
async function execAction(env: SeqEnv, list: unknown, st: SeqState): Promise<void> {
    await runActionSteps(execSteps, env, list, st);
}

function initialState(ctx: RunnerContext, actionId: string, opts: RunOpts): SeqState {
    return {
        actionId,
        formValues: opts.formValues || {},
        vars: { ...ctx.live.current.vars },
        // The ROW that triggered this, when one did. A row click hands the
        // row over, and the inspector's own picker (and every template)
        // teaches `item.<field>` for it — so without this, "open THIS
        // ticket" resolved to undefined and the next screen opened blank.
        // A loop step overwrites both for the duration of its body.
        item: opts.item,
        index: opts.index,
        // The VALUE beside the row, when the trigger carries one — a kanban
        // drop's target column, an onChange's new value. `value` has been a
        // declared scope root on both sides all along, but nothing ever put
        // the payload's value into it, so `expr: 'value'` always read
        // undefined while `form.value` worked.
        value: opts.value,
        lastResult: undefined,
        // What a return_to_app step handed back, collected across the whole
        // sequence and applied once at the end.
        appEffects: null,
        error: null,
    };
}

/**
 * Only a server-touching sequence shows the triggering control's spinner
 * (and guards re-entry). Pure client sequences run synchronously. False when
 * the run must not start.
 */
async function prepareServerRun(ctx: RunnerContext, actionId: string): Promise<boolean> {
    if (ctx.live.current.actionState[actionId]?.status === 'running') return false;
    const beforeServerStep = ctx.live.current.beforeServerStep;
    if (beforeServerStep) {
        // The server resolves the step from the definition IT has; make
        // sure that is the one on screen before handing it an ordinal.
        const ready = await beforeServerStep();
        if (ready && ready.ok === false) {
            showToast('danger', ready.error || ctx.tr('studio_apps_runtime.actions.not_saved', 'Your latest changes could not be saved, so this was not run.'));
            return false;
        }
    }
    ctx.setEntry(actionId, { status: 'running', result: undefined, error: null });
    return true;
}

type RunOutcome = 'success' | 'error' | 'cancelled' | 'aborted';

/** The failed action's state; a field rule's per-field sentences ride along only when there are any. */
function errorEntry(message: string, e: unknown): ActionEntry {
    const fieldErrors = e instanceof StepFailure ? e.fieldErrors : null;
    return { status: 'error', result: undefined, error: message, ...(fieldErrors ? { fieldErrors } : {}) };
}

/**
 * The run log of this click (./runEnd): one run key for every server step, and the one end report
 * when it settles. `aborted` (a declined confirm or onError stop) ends as success when a handler
 * dealt with a failure, else as cancelled.
 */
function runEnder(ctx: RunnerContext, actionId: string, state: SeqState, hasServer: boolean): (outcome: RunOutcome, error?: string | null) => void {
    if (hasServer) state.run = newRunTrack();
    return (outcome, error) => {
        const status = outcome === 'aborted' ? (state.run?.handled ? 'success' : 'cancelled') : outcome;
        void reportRunEnd(ctx.appId, actionId, !!ctx.draft, state.run, { status, error });
    };
}

/** How a sequence that threw settles: the run log, the control's state, the toast. False: it did not run to the end. */
interface ThrownRun {
    env: SeqEnv;
    action: RunnableAction;
    opts: RunOpts;
    state: SeqState;
    end: (outcome: RunOutcome, error?: string | null) => void;
}
async function settleThrown({ env, action, opts, state, end }: ThrownRun, e: unknown): Promise<boolean> {
    const { ctx, actionId, hasServer } = env;
    if (e === SEQ_ABORT) {
        end('aborted');
        // Declined confirm / handled onError — settle without an error.
        if (hasServer) {
            ctx.setEntry(actionId, state.lastResult !== undefined
                ? { status: 'success', result: state.lastResult, error: null }
                : { status: 'idle', result: undefined, error: null });
        }
        return !!state.run?.handled;
    }
    if (e === CANCELLED || !ctx.alive.current) { end('cancelled'); return false; }
    const message = state.error || failureMessage(e, ctx.tr);
    end('error', message);
    // A server-touching sequence surfaces the error on the triggering
    // control (status:'error'); every failed sequence also toasts so the
    // abort is never silent. onError effects (if any) apply afterwards.
    if (hasServer) ctx.setEntry(actionId, errorEntry(message, e));
    showToast('danger', message);
    await ctx.applyEffects(action.onError, { formId: opts.formId, formName: opts.formName });
    return false;
}

/** Resolves true when the sequence settled as a success (an event slot with several actions goes on to the next one), false otherwise. */
export async function runSequence(ctx: RunnerContext, actionId: string, action: RunnableAction, opts: RunOpts): Promise<boolean> {
    const steps = normalizeSequence(action);
    // Follows call_action, so a server step inside a called action shows the spinner too.
    const hasServer = sequenceHasServerStep(steps, ctx.live.current.definition?.actions);
    if (hasServer && !(await prepareServerRun(ctx, actionId))) return false;

    const env: SeqEnv = { ctx, actionId, hasServer, indexMap: buildStepIndexMap(steps), liveBag: makeLiveBag(ctx, actionId), callChain: [actionId], echoKind: usesRegistryKind(steps) };
    const state = initialState(ctx, actionId, opts);
    const end = runEnder(ctx, actionId, state, hasServer);
    try {
        const returned = await runActionSteps(execSteps, env, steps, state);
        end('success');
        // A return with a value leaves it as the action's result, also when no step reached the server.
        if (hasServer || (returned && state.lastResult !== undefined)) ctx.setEntry(actionId, { status: 'success', result: state.lastResult, error: null });
        opts.onResult?.(state.lastResult); // this run's own result, for the caller that asked (RunOpts.onSettled)
        await ctx.applyEffects(mergeAppEffects(action.onSuccess, state.appEffects), { formId: opts.formId, formName: opts.formName, effectsUnknown: !!state.effectsUnknown });
        return true;
    } catch (e) {
        return settleThrown({ env, action, opts, state, end }, e);
    }
}
