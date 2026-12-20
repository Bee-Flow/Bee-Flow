// @typecheck
/**
 * Step dispatch for one run (moved verbatim out of execution.js's
 * executeAutomation).
 *
 * makeStepDispatcher builds the `dispatchStep` closure runDag calls for every
 * step: the leaf switch by step type (./stepLeaf.js), per-item iteration (forEach), pinned and
 * disabled steps, the cancellation check between steps, the initial-failure
 * and retry rows, and the pause rows of an approval or a form page.
 *
 * Collaborators that sit inside the server's large import cycle (the
 * automation store, the engine, safety, cancellation, ...) are not required
 * here: execution.js hands them in as `deps` (its RUN_DEPS), so this module
 * stays outside that cycle (lint:scc-ratchet).
 */

const { RunCancelledError, isRunCancelled } = require('./runCancelled.mts');
const { bestEffort } = require('../../utils/bestEffort');
const { classifyUnknownError } = require('../automationErrors');
const { safeDescribeStepError } = require('../../utils/stepErrorInfo');
const { resolveDeep, withBindingLog } = require('../automationModel/bind');
const { noteStepBindingMisses } = require('./bindingMisses');
const log = require('../../telemetry/log');
const { actionRetry, attemptAction } = require('./actionAttempts');
const { makeLeafRunner } = require('./stepLeaf');

/**
 * The branch label a DISABLED brancher routes on, or null for a plain step.
 *
 * A disabled step returns `{disabled: true}` and nothing else, so runDag found
 * no `branch` on it and fell back to 'on_success' — which matches none of an
 * If/Switch/Guard's then/else/case:* edges. Disabling one of those therefore
 * ended the whole run right there, status success, no warning: everything after
 * the node silently stopped existing (W4-11).
 *
 * The semantic chosen here is "a disabled node is not there": it passes through
 * on its CONTINUE port — `then` for condition/guard (the same port
 * buildLinearEdges uses to continue a linear body past a brancher), and the
 * configured `defaultBranch` (else the default port) for a switch. Passing
 * through EVERY outgoing branch edge was the alternative and was rejected: it
 * would run both sides of an If at once and duplicate whatever side effects
 * hang off them, which is a worse surprise than the one being fixed.
 *
 * If that port has no edge, runDag's default-port rescue and its dead-end
 * breadcrumb take it from there — the run says so instead of ending silently.
 */
function disabledPassThroughBranch(step) {
    if (step.type === 'condition' || step.type === 'guard') return 'then';
    if (step.type === 'switch') return `case:${step.defaultBranch || 'default'}`;
    return null;
}

/** The input snapshot a step row records: resolved without secrets. */
function inputSnapshotOf(step, state_) {
    return step.inputs ? resolveDeep(step.inputs, state_, { allowSecrets: false }) : null;
}

/**
 * A step that does not run: pinned (n8n-style data pinning) or disabled. Its
 * result, or null for a step that runs.
 */
function pinnedOrDisabled(step, state_, stepStartedAt) {
    // When a step has `pinnedOutput` we skip the real handler and emit the
    // pinned value verbatim — saves upstream API/model calls during iterative
    // debugging. Pinned steps record as 'success' with source='pinned' so
    // audit trails distinguish synthetic outputs from live ones.
    if (step.pinnedOutput !== undefined && step.pinnedOutput !== null) {
        return {
            output: step.pinnedOutput,
            startedAt: stepStartedAt,
            inputSnapshot: inputSnapshotOf(step, state_),
            pinned: true,
            // 'pinned' status threads through runDag's recordedStatus
            // mapper so audit rows can distinguish synthetic from live
            // outputs without having to inspect the output JSON itself.
            skippedReason: 'pinned',
        };
    }
    // n8n-style "disable this node" toggle. Disabled steps pass their
    // resolved input through as `{ disabled: true, input }` so downstream
    // bindings don't crash on undefined, and never call into integrations /
    // models / notifications.
    if (step.disabled) {
        const passThrough = disabledPassThroughBranch(step);
        return {
            output: { disabled: true, ...(passThrough ? { branch: passThrough } : {}) },
            startedAt: stepStartedAt,
            inputSnapshot: inputSnapshotOf(step, state_),
            skippedReason: 'disabled',
        };
    }
    return null;
}

/**
 * Where a failure row goes. Sub-step recording: namespace ids under the
 * calling call_layer step (ctx_.stepRecord.prefix) and suppress entirely
 * inside unrecorded loop bodies — mirrors the runDag record sites.
 */
function recordSlot(step, ctx_) {
    return {
        recStepId: (ctx_.stepRecord?.prefix || '') + step.id,
        recParentStepId: ctx_.stepRecord?.parentStepId || null,
        recSuppressed: !!ctx_.stepRecord?.suppress,
    };
}

async function cancelStep(deps, step, ctx, startedAt, attempts) {
    const slot = recordSlot(step, ctx);
    if (!slot.recSuppressed && ctx.runId) {
        await deps.automationStore.recordRunStep({
            runId: ctx.runId, stepId: slot.recStepId, parentStepId: slot.recParentStepId,
            stepType: step.type, attempts, status: 'cancelled', startedAt,
            finishedAt: new Date().toISOString(), input: null, output: null, error: null,
        });
        ctx.emitLifecycle?.('step.finished', { stepId: slot.recStepId, status: 'cancelled' });
    }
    throw new RunCancelledError();
}

/** Record the failed attempt before another may start. A pause is a control
 * signal and always leaves the loop immediately. */
async function recordAttemptFailure(deps, err, f, attempt) {
    const { automationStore } = deps;
    const { ApprovalRequiredError, FormInputRequiredError, secretValuesFor } = deps.engine;
    const { step, ctx_, state_, bindingLog } = f;
    const bindingWarnings = noteStepBindingMisses({ step, entries: bindingLog, ctx: ctx_, runState: state_ });
    const input = inputSnapshotOf(step, state_);
    const slot = recordSlot(step, ctx_);
    const row = {
        runId: ctx_.runId, stepId: slot.recStepId, parentStepId: slot.recParentStepId, stepType: step.type,
        attempts: attempt.number, startedAt: attempt.startedAt, finishedAt: new Date().toISOString(),
        input, secretValues: secretValuesFor(state_), bindingWarnings,
    };
    const wait = err instanceof require('./durableWait.mts').DurableWaitRequired ? err : null;
    if (wait || err instanceof ApprovalRequiredError || err instanceof FormInputRequiredError) {
        const isForm = err instanceof FormInputRequiredError;
        if (!slot.recSuppressed) {
            // The resumer needs the rendered config. Its template inputs may
            // have changed by then. Dry approvals keep the routing preview.
            await automationStore.recordRunStep({
                ...row, status: wait?.waitStatus || (isForm ? 'awaiting_form' : 'awaiting_approval'),
                output: wait ? { expiresAt: wait.expiresAt }
                    : isForm ? { form: err.form } : { prompt: err.prompt, ...(err.preview ? { _preview: err.preview } : {}) },
                error: null,
            });
        }
        throw err;
    }
    // An error edge upserts exactly this row as handled, with its own
    // timestamps, classification and message. A parent has its own row.
    err.finalAttempt = row.attempts;
    err.attemptStartedAt = row.startedAt;
    err.attemptFinishedAt = row.finishedAt;
    if (!slot.recSuppressed) {
        await automationStore.recordRunStep({
            ...row, status: 'error', output: null, error: err.message,
            errorClass: err.errorClass || classifyUnknownError(err),
            errorInfo: safeDescribeStepError(err, { step, inputs: input }),
        });
    }
}

/** Collect binding diagnostics once per attempt, including the last one. */
async function dispatchAttempt(f, attempt) {
    const { step, ctx_, state_, mode_, executeStepWithIteration } = f;
    f.bindingLog = [];
    const result = await withBindingLog(f.bindingLog, () => executeStepWithIteration(step, ctx_, state_, mode_, attempt.progress));
    result.startedAt = f.stepStartedAt;
    result.inputSnapshot = inputSnapshotOf(step, state_);
    const misses = noteStepBindingMisses({ step, entries: f.bindingLog, ctx: ctx_, runState: state_ });
    if (misses) result.bindingWarnings = misses;
    if (attempt.number > 1) {
        result.attempt = attempt.number;
        result.attemptStartedAt = attempt.startedAt;
    }
    return result;
}

/**
 * The `dispatchStep` of one run: what runDag (and every container step that
 * recurses through it) calls to execute a single step.
 *
 * @param {any} deps  execution.js's RUN_DEPS
 * @param {{ run: import('./runSetup').RunRow, cancelSignal: AbortSignal, runPolicy: import('./runPolicy').RunPolicy, onDryRunStep?: (id: string) => void }} args
 *   `run` is the run row (its id addresses the cancel flag), `cancelSignal` the run's in-process
 *   cancel signal, `runPolicy` the automation's run policy (default retry)
 */
function makeStepDispatcher(deps, { run, cancelSignal, runPolicy, onDryRunStep }) {
    const { isCancelRequested } = deps;
    const { execForEachStep } = deps.engine;

    // Dispatch a single step by type — no iteration (./stepLeaf.js). Container/
    // control steps (loop, parallel, call_layer) recurse via the `dispatchStep`
    // closure below, handed over as a getter: it's only *called* at run time,
    // by when the const is assigned.
    const runStepLeaf = makeLeafRunner(deps, () => dispatchStep);

    // Wrap a leaf step with optional per-item iteration. When `step.forEach`
    // is set the step runs once per array element (see execForEachStep);
    // the fan-out owns its retries so a successful item cannot run twice.
    const executeStepWithIteration = async (step, ctx_, state_, mode_, progress) => {
        if (step.forEach && step.forEach.overRef) {
            // Same cancellation contract as dispatchStep, checked between
            // every iterated item (both the in-process signal and the
            // cross-process DB flag).
            const itemCtx = ctx_.runPolicy ? ctx_ : { ...ctx_, runPolicy };
            return execForEachStep(step, itemCtx, state_, mode_, runStepLeaf, assertNotCancelled);
        }
        return runStepLeaf(step, ctx_, state_, mode_, progress);
    };

    // Cancellation is checked between every step — and between every try of
    // one step (attemptAction). We honour both the in-process AbortSignal (fast
    // path for local cancels) and the cross-process DB flag (handles cancels
    // issued against a different runner pod).
    const assertLocallyActive = () => {
        if (cancelSignal.aborted) throw new RunCancelledError();
    };
    const assertNotCancelled = async () => {
        assertLocallyActive();
        if (await isCancelRequested(run.id)) throw new RunCancelledError();
        assertLocallyActive();
    };

    const dispatchStep = async (step, ctx_, state_, mode_) => {
        const stepStartedAt = new Date().toISOString();
        // Defensive: a step missing `id` would crash recordRunStep
        // (step_id is NOT NULL). Synthesize one so we never write null
        // and so retries / errors still get a unique row.
        if (!step.id) {
            step.id = `unknown_${Math.random().toString(36).slice(2, 8)}`;
            log.warn(`[AutomationRunner] Step missing id; synthesized ${step.id}`);
        }
        const f = { step, ctx_, state_, mode_, stepStartedAt, executeStepWithIteration, bindingLog: [] };
        let nextAttempt = 1;
        try {
            await assertNotCancelled();
            const notRun = pinnedOrDisabled(step, state_, stepStartedAt);
            if (notRun) return notRun;
            // Private to this test run. An observer disconnecting must never fail the step.
            try { onDryRunStep?.(step.id); } catch (error) { bestEffort('automationRunner:dryRunStep', error); }
            return await attemptAction({
                retry: step.forEach?.overRef ? null : actionRetry(step, runPolicy),
                signal: cancelSignal,
                checkCancel: assertNotCancelled,
                perform: attempt => dispatchAttempt(f, attempt),
                failed: (error, attempt) => {
                    nextAttempt = attempt.number + 1;
                    return recordAttemptFailure(deps, error, f, attempt);
                },
            });
        } catch (err) {
            if (isRunCancelled(err) || cancelSignal.aborted) {
                return cancelStep(deps, step, ctx_, stepStartedAt, nextAttempt);
            }
            throw err;
        }
    };

    return Object.assign(dispatchStep, { assertLocallyActive });
}

module.exports = { disabledPassThroughBranch, makeStepDispatcher };

/**
 * A step definition, as far as dispatch reads it.
 * @typedef {{ id?: string, type: string, inputs?: Record<string, unknown>, defaultBranch?: string,
 *   pinnedOutput?: unknown, disabled?: boolean, forEach?: { overRef?: string }, retry?: { max?: number } }} DispatchStep
 */

/**
 * The run context a step is dispatched with, as far as dispatch reads it.
 * @typedef {{ runId?: string, stepRecord?: { prefix?: string, parentStepId?: string|null, suppress?: boolean },
 *   _bindingMisses?: import('./bindingMisses').RunBindingMiss[] }} DispatchCtx
 */

/** @typedef {import('../automationModel/bind').BindRunState} BindRunState */

/** @typedef {import('../automationModel/bind').BindingMiss} BindingMiss */

/** @typedef {(step: DispatchStep, ctx_: DispatchCtx, state_: BindRunState, mode_?: string) => Promise<any>} StepRunner */
