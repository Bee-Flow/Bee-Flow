// @typecheck
/**
 * Flow-container steps (extracted verbatim from engine.js): parallel
 * branches, loop bodies, per-step forEach fan-out, inline layers and
 * external Steps (call_block) — everything that runs a sub-DAG.
 */

const { isRunCancelled } = require('./runCancelled.mts');
const { classifyUnknownError } = require('../automationErrors');
const { resolveInputs } = require('../automationModel/bind');
const { sharedRunMarkers } = require('./publicValues');
const {
    cloneRunValue, MAX_LAYER_DEPTH, LOOP_ROOT_ID, PARALLEL_ROOT_ID,
    refIsSynthetic, COLLECTION_OP_MAX_ITEMS, isToolErrorResult,
} = require('./shared');
const { isRunPause } = require('./execApproval');
const { unresolvedListMessage } = require('./execCollections');
const { runDag } = require('./runDag');
const { resolveForEachItems } = require('./forEachScope');
const { noteTruncation } = require('./truncations');
const { buildLinearEdges } = require('./linearEdges');
const { coerceLayerInputs } = require('./layerParams');
const { forEachConcurrencyFor, runIndexedPool } = require('./forEachConcurrency');
const { failedItemRow, allItemsFailedError } = require('./forEachFailure.mts');
const { itemOutcome } = require('./itemOutcome.mts');
const { fallback } = require('../../utils/bestEffort');
const { boundedStepRetry } = require('./runPolicy');
const { cancellableSleep } = require('./cancellableSleep');

// ── Parallel branches ───────────────────────────────────
//
// step.branches: Step[][] — each entry is a list of steps to run in
// sequence. Branches run concurrently with Promise.allSettled; output
// is { branches: [{ status, output, error? }, ...] }.
//
// Per-branch failures don't fail the whole step by default; set
// `step.failOnAnyBranchError: true` to flip that semantics. This matches
// Power Automate's "Run after" behaviour where parallel branches default
// to soft-fail unless explicitly chained.
async function execParallel(step, ctx, runState, mode, dispatchSubStep) {
    const branches = Array.isArray(step.branches) ? step.branches : [];
    if (branches.length === 0) {
        return { output: { branches: [] } };
    }
    const results = await Promise.allSettled(branches.map((branchSteps, branchIndex) => {
        // Each branch needs its own `steps` map so concurrent writes don't
        // clobber sibling branches. Upstream steps are visible (the clone
        // copies them in); branch-internal writes stay local. Per-branch
        // step outputs are still persisted to `automation_run_steps` via
        // recordRunStep so the run history captures everything.
        const subState = {
            ...runState,
            steps: { ...(runState.steps || {}) },
            parallel: { ...(runState.parallel || {}), _branchIndex: branchIndex },
        };
        // The synthesized root id has to match the one buildLinearEdges wires
        // the first body step from. It didn't: buildLinearEdges hardcoded
        // '__loop_root__', so `adj.get('__parallel_root__')` was undefined, the
        // queue drained on the first turn and EVERY branch reported success
        // with output null — a parallel node executed zero steps and the run
        // still finished green (node-audit W4-9).
        const subDef = {
            steps: branchSteps || [],
            edges: buildLinearEdges(branchSteps || [], PARALLEL_ROOT_ID),
            trigger: { id: PARALLEL_ROOT_ID },
        };
        return runDag(subDef, { ...ctx, _branchIndex: branchIndex }, subState, mode, dispatchSubStep, { recordSteps: true, branchIndex });
    }));
    // An approval pause inside a branch is a control-flow signal, not a
    // branch failure — Promise.allSettled would otherwise flatten it into
    // a plain rejected result, and with the default failOnAnyBranchError
    // false the parallel step would report success and the run would
    // complete, silently skipping the human approval gate. Propagate it
    // unconditionally, the same way runDag itself always rethrows it.
    // Cancellation also takes precedence over a pause in another branch.
    for (const result of results) {
        if (result.status === 'rejected' && isRunCancelled(result.reason)) throw result.reason;
    }
    const approvalRejection = results.find(
        /** @returns {r is PromiseRejectedResult} */
        r => r.status === 'rejected' && isRunPause(r.reason),
    );
    if (approvalRejection) throw approvalRejection.reason;
    const branchOutputs = results.map((r, idx) => {
        if (r.status === 'fulfilled') {
            const reason = r.value?.skippedReason;
            return { branchIndex: idx, output: r.value?.lastOutput ?? null, ...itemStatus(reason) };
        }
        const reason = r.reason;
        return {
            branchIndex: idx,
            status: 'error',
            error: reason?.message || String(reason),
            errorName: reason?.name || null,
            errorStack: reason?.stack || null,
            errorCause: reason?.cause ? (reason.cause.message || String(reason.cause)) : null,
        };
    });
    if (step.failOnAnyBranchError && branchOutputs.some(b => b.status === 'error')) {
        const firstError = branchOutputs.find(b => b.status === 'error');
        throw new Error(`Parallel branch ${firstError.branchIndex} failed: ${firstError.error}`);
    }
    return { output: { branches: branchOutputs }, ...skipMarker(itemOutcome(branchOutputs).skippedReason) };
}

function skipMarker(reason) {
    return reason ? { skippedReason: reason } : {};
}

function itemStatus(reason) {
    return reason ? { status: 'skipped', skippedReason: reason } : { status: 'success' };
}

async function execLoop(step, ctx, runState, mode, dispatchSubStep) {
    const resolved = await require('./tables/handleRows.mts').rowsOfTableValue(require('../automationModel/bind').walkList(step.overRef, runState), ctx, COLLECTION_OP_MAX_ITEMS); // a table handle: its rows
    if (!Array.isArray(resolved)) {
        // Top-level skippedReason → runDag records the row as 'skipped', not
        // a green success (A10). An UNRESOLVED source is not the same thing
        // as an empty list — the old `|| []` fallback made a typo'd overRef
        // run zero iterations and report success.
        // Same sentence as the other two unresolved-list paths (BFSF-370): a
        // Loop and a run-once-per-item step fail the author's expectation
        // identically, so they should not explain themselves differently.
        return {
            output: { iterations: 0, results: [], skipped: unresolvedListMessage('the list it loops over', step.overRef, resolved) },
            skippedReason: 'overref_unresolved',
        };
    }
    const list = resolved;
    const itemVar = step.itemVar || 'item';
    // batchSize=1 (default/omitted) is BYTE-IDENTICAL to pre-batching
    // behavior: a single element bound to loop.<itemVar>, one iteration per
    // item. batchSize>1 binds a SLICE (an array of up to batchSize items)
    // instead — n8n's Split-In-Batches semantics.
    const batchSize = Math.max(1, Number(step.batchSize) || 1);
    // maxIterations caps ITERATIONS, as the label/chip/validator all say —
    // it must not slice the ITEM list before batching, or batchSize 10 +
    // max 100 over 500 items would run only 10 iterations and silently drop
    // 400 items (A9). batchSize=1 is unchanged (items == iterations).
    const maxIter = Math.min(step.maxIterations || 100, 1000);
    const totalIter = batchSize === 1 ? list.length : Math.ceil(list.length / batchSize);
    const cappedIter = Math.min(totalIter, maxIter);
    const items = list.slice(0, Math.min(list.length, cappedIter * batchSize));
    const truncated = totalIter > cappedIter;
    if (truncated) {
        noteTruncation({
            step, ctx, runState, unit: batchSize === 1 ? 'items' : 'batches',
            processed: cappedIter, total: totalIter, implicitCap: !step.maxIterations,
        });
    }
    const results = [];
    // Loop bodies are NOT individually recorded (each iteration would
    // collide on the (run_id, step_id, attempts) PK). suppress:true also
    // mutes the dispatchStep error/approval record sites AND any layer
    // called from inside the body — a call_layer in a loop records nothing.
    const loopCtx = { ...ctx, stepRecord: { prefix: '', parentStepId: null, suppress: true } };
    // Dry-run taint: iterating a synthesized array makes every loop.<var>
    // binding inside the body synthetic (see execForEachStep).
    const sourceSynthetic = mode === 'dry_run' && refIsSynthetic(step.overRef, runState, ctx);
    const iterationCount = cappedIter;
    for (let i = 0; i < iterationCount; i++) {
        const itemOrBatch = batchSize === 1 ? items[i] : items.slice(i * batchSize, i * batchSize + batchSize);
        const subState = {
            ...runState,
            loop: { ...(runState.loop || {}), [itemVar]: itemOrBatch, _index: i },
            _syntheticLoopVars: { ...(runState._syntheticLoopVars || {}), [itemVar]: sourceSynthetic },
        };
        const subDef = { steps: step.body || [], edges: buildLinearEdges(step.body || [], LOOP_ROOT_ID), trigger: { id: LOOP_ROOT_ID } };
        const subRun = await runDag(subDef, loopCtx, subState, mode, dispatchSubStep, { recordSteps: false });
        results.push({ index: i, item: itemOrBatch, output: subRun.lastOutput, ...itemStatus(subRun.skippedReason) });
    }
    const { counts, skippedReason } = itemOutcome(results);
    return {
        ...skipMarker(skippedReason),
        // `truncated`/`totalItems` are additive observability keys: a loop
        // that hit its iteration cap would drop the tail silently (A9).
        output: {
            iterations: iterationCount, results, ...counts,
            ...(truncated ? {
                truncated: true, totalItems: list.length,
                processedItems: items.length, skippedItems: list.length - items.length,
            } : {}),
        },
        ...(mode === 'dry_run' && sourceSynthetic ? { dryRunSynthesised: true, dryRunFallback: 'synthetic_input' } : {}),
    };
}

/**
 * Per-step iteration ("run once per item"). When a leaf step carries
 * `step.forEach = { overRef, itemVar, maxIterations }`, run the step's own
 * leaf handler once per element of the resolved array, binding
 * `loop.<itemVar>` (+ `loop._index`) for each pass. Unlike the `loop`
 * container step this wraps the SAME step (no body subgraph) — it's the
 * implicit fan-out auto-map sets up when you wire an array-producing step
 * into one whose inputs match the array's element fields.
 *
 * Per-item failures are COLLECTED (continue-on-error) rather than aborting
 * the whole step, so a bulk fan-out over many items doesn't die on one bad
 * element; cancellation / approval still propagate. Output mirrors
 * execLoop's `{ iterations, results:[{index,item,output}] }` shape (plus
 * succeeded/failed counts) so downstream `steps.<id>.output.results`
 * bindings and the collection ops (filter/limit/…) keep working unchanged.
 *
 * `runLeaf` is the dispatch-by-type closure (no iteration) from the
 * enclosing executeAutomation scope, so container steps nested in a
 * forEach still recurse correctly.
 * @param {string} mode
 */
async function execForEachStep(step, ctx, runState, mode, runLeaf, checkCancel = null) {
    const fe = step.forEach || {};
    const list = require('../automationModel/bind').walkList(fe.overRef, runState);
    if (!Array.isArray(list)) {
        // Top-level skippedReason → recorded as 'skipped', not success (A10).
        // The message names the binding and the remedy (BFSF-370) — a bare
        // "did not resolve to an array" left the author staring at
        // Iterations: 0 / Succeeded: 0 with nothing to act on.
        return {
            output: {
                iterations: 0, succeeded: 0, failed: 0, results: [],
                skipped: unresolvedListMessage('the list it runs once per item over', fe.overRef, list),
            },
            skippedReason: 'overref_unresolved',
        };
    }
    // A list inside a list keeps its outer items (`forEach.parents`, see
    // forEachScope.js): per item, the element it came from is bound under the
    // name it had before the step was moved down a level.
    const { scopes, noMatch } = resolveForEachItems(fe, runState, list);
    if (noMatch) {
        // `orders[*].line_items.properties` resolves to [] on every order — a
        // path that fits none of the data, not an empty source. Zero runs in
        // green is what the author would see, so say what did not match.
        return {
            output: {
                iterations: 0, succeeded: 0, failed: 0, results: [],
                skipped: `This step works through a list, but the list it runs once per item over \`${fe.overRef}\` matched none of the ${noMatch.count} items of \`${noMatch.outer}\`. `
                    + 'Pick the list again under "Run once per item", or re-run the step that produces it.',
            },
            skippedReason: 'overref_unresolved',
        };
    }
    // Hard platform ceiling first — fail loudly through on_error rather than
    // fanning out hundreds of thousands of API calls. Same error class as
    // resolveArrayRef so run-history facets group it.
    if (list.length > COLLECTION_OP_MAX_ITEMS) {
        /** @type {import('./runnerError.types').RunnerError} */
        const err = new Error(`forEach input has ${list.length} items (max ${COLLECTION_OP_MAX_ITEMS}). Add a limit/filter step upstream or raise AUTOMATION_COLLECTION_MAX_ITEMS.`);
        err.errorClass = 'collection_too_large';
        throw err;
    }
    const max = Math.min(fe.maxIterations || 100, 1000);
    const items = list.slice(0, max);
    // Did the cap actually bite? `maxIterations` is optional (validate.js only
    // range-checks it when present), so the default 100 applies to every
    // fan-out whose author never set one — and the tail was dropped with the
    // run finishing green and `iterations`/`succeeded` agreeing with each
    // other, which looks exactly like a complete pass. execLoop reports the
    // same fact with the same two keys (A9); a "run once per item" step is the
    // other half of that feature and must not stay quieter about it.
    const truncated = list.length > items.length;
    if (truncated) {
        noteTruncation({ step, ctx, runState, processed: items.length, total: list.length, implicitCap: !fe.maxIterations });
    }
    const itemVar = fe.itemVar || 'item';
    // Dry-run taint: when the source array itself is synthesized, every
    // per-item loop.<var> binding is fake — the leaf executor synthesizes
    // instead of dispatching N doomed live calls.
    const sourceSynthetic = mode === 'dry_run' && refIsSynthetic(fe.overRef, runState, ctx);
    const results = [];
    let anyItemSynthesised = false;
    const extras = require('./forEachExtras.mts').fanOutExtras(); // withheld tools, the AI's verdict
    // §WS2.5 — step.retry applies PER ITEM here. A fan-out is N executions of the
    // step body, so retrying the WHOLE forEach from the outer dispatch loop would
    // re-run already-succeeded items. We own retry at the item level instead.
    // nosemgrep: ajinabraham.njsscan.eval.eval_node.eval_nodejs -- the only timer below is setTimeout(fn, ms) with a function and a numeric delay; nothing is evaluated
    // Bounded like the single-step retry (runPolicy.boundedStepRetry): the
    // stored value is not validated anywhere else.
    const storedRetry = boundedStepRetry(step.retry);
    const retry = (storedRetry && storedRetry.max > 0) ? storedRetry : null;
    const maxAttempts = retry ? retry.max + 1 : 1;
    // Which steps may run items side by side, and how many, is decided in
    // forEachConcurrency.js: read-only fetches, data_extraction and an ai_step
    // that cannot be offered tools. Results keep their item order. Identical
    // items started at the same moment may both call the model before the
    // first answer is stored for reuse (askOnce).
    const concurrency = forEachConcurrencyFor(step, mode);
    /**
     * @param {number} i
     */
    const runItem = async (i) => {
        // Honour cancellation between items — a long fan-out (hundreds of
        // API calls) must stop promptly, not only at the next step boundary.
        if (checkCancel) await checkCancel();
        const parentVars = scopes ? scopes[i] : null;
        const subState = {
            ...runState,
            loop: { ...(runState.loop || {}), ...(parentVars || {}), [itemVar]: items[i], _index: i },
            _syntheticLoopVars: {
                ...(runState._syntheticLoopVars || {}),
                ...(parentVars ? Object.fromEntries(Object.keys(parentVars).map(k => [k, sourceSynthetic])) : {}),
                [itemVar]: sourceSynthetic,
            },
        };
        /** @type {import('./runnerError.types').RunnerError | null} */
        let lastErr = null;
        let out = null;
        let ok = false;
        let skippedReason;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const r = await runLeaf(step, ctx, subState, mode);
                out = r?.output ?? null;
                skippedReason = r?.skippedReason;
                if (r?.dryRunSynthesised) anyItemSynthesised = true;
                extras.note(r);
                ok = true;
                break;
            } catch (e) {
                // Run pauses (approval, form page) and cancellation are not
                // per-item errors — they must halt the run, not get swallowed
                // into the results.
                if (isRunPause(e) || isRunCancelled(e)) throw e;
                lastErr = e;
                if (attempt < maxAttempts) {
                    // The wait ends with the run, and a cancelled run does not
                    // try the item again.
                    await cancellableSleep(retry?.backoffMs || 0, ctx?.cancelSignal);
                    if (checkCancel) await checkCancel();
                }
            }
        }
        // A tool that returns a soft `{ error }` object instead of throwing is
        // a FAILED iteration, in dry run as much as live. The single-step path
        // deliberately keeps such a result green during a dry run so the
        // builder can plan without credentials, but inside a fan-out that
        // carve-out hid a real misconfiguration: a forEach whose step had no
        // `path` input reported "succeeded: 4, failed: 0" with
        // {error:"path is required"} tucked inside every item, and the builder
        // read the green count and moved on (2026-09-12). Counting it honestly
        // also means an all-error fan-out throws foreach_all_failed below.
        if (ok && step.type === 'integration_action' && isToolErrorResult(out)) {
            ok = false;
            lastErr = new Error(String(out.error));
            lastErr.errorClass = 'tool_error';
        }
        if (ok) {
            results[i] = { index: i, item: items[i], output: out, ...itemStatus(skippedReason) };
        } else {
            results[i] = failedItemRow({ index: i, item: items[i], err: lastErr, errorClass: lastErr.errorClass || classifyUnknownError(lastErr), attempts: maxAttempts });
        }
    };
    // A worker pool, not fixed batches: a slow item no longer holds the next
    // ones back. After a pause or cancellation no new item starts, the ones in
    // flight settle, and the first rejection is rethrown.
    await runIndexedPool(items.length, concurrency, runItem);
    // §WS2.5 — a fan-out where EVERY item failed is a real step failure, not a
    // green 'success'. Throw so it routes the on_error edge / is recorded as an
    // error. Continue-on-error still applies for PARTIAL failures (those return
    // fulfilled with a `failed` count). See forEachFailure.mts.
    const { counts, skippedReason } = itemOutcome(results);
    if (items.length > 0 && counts.failed === items.length) throw allItemsFailedError(results);
    return {
        ...skipMarker(skippedReason),
        // `truncated`/`totalItems` are the same additive observability keys
        // execLoop emits, and mean the same thing: the fan-out stopped at its
        // iteration cap and `list.length - iterations` items were never
        // processed. Additive, so existing `results`/`iterations` bindings are
        // untouched, and absent entirely on a complete pass.
        output: {
            iterations: items.length, ...counts, results,
            ...(truncated ? {
                truncated: true, totalItems: list.length,
                processedItems: items.length, skippedItems: list.length - items.length,
            } : {}),
        },
        // Propagate dry-run taint: a fan-out over synthetic data (or whose
        // items were synthesized) produces synthetic aggregate results.
        ...(mode === 'dry_run' && (sourceSynthetic || anyItemSynthesised) ? { dryRunSynthesised: true, dryRunFallback: 'synthetic_input' } : {}),
        ...extras.result(),
    };
}

/**
 * Call a Layer — an inline sub-flow stored at `definition.layers[layerKey]`
 * (a full mini-definition: layer_input trigger + steps incl. a layer_output
 * step + edges). Modelled on execLoop: resolve mapped inputs from the PARENT
 * runState, run the layer's own DAG in a fresh isolated runState (inputs land
 * in `trigger.output.<param>`), and return the layer's declared output
 * (`layer_output` step) as this step's output.
 *
 * Sub-step recording: the layer's internal steps ARE recorded, namespaced as
 * `<callStepId>/<subStepId>` (nested: `cl1/cl2/out`) with `parent_step_id`
 * pointing at the recorded id of the calling step, so the run history can
 * nest them. The (run_id, step_id, attempts) PK stays collision-free because
 * the prefix is unique per call step. When the surrounding context is
 * suppressed (loop bodies), the layer records nothing — parity with today's
 * unrecorded loop bodies.
 *
 * Safety: ctx.layerStack carries the chain of layerKeys so direct (A→A) and
 * transitive (A→B→A) recursion is rejected at runtime (validation also
 * rejects cycles at save time — this is the backstop), plus a hard
 * MAX_LAYER_DEPTH cap. The layer runs under the SAME ctx (user/session), so
 * the per-tool permission re-check inside execIntegrationAction governs every
 * nested step. Cancellation + hard-timeout propagate for free (same
 * dispatchStep closure).
 */
async function execCallLayer(step, ctx, runState, mode, dispatchSubStep) {
    if (!step.layerKey) {
        if (step.layerId) {
            // Pre-migration shape (call_layer pointed at a standalone
            // automations row). The boot migration rewrites these; a row
            // that slipped through (e.g. restored from an old version
            // snapshot) needs a re-save to re-embed the layer.
            throw new Error(`Step "${step.id}" uses a legacy layer reference — re-save this automation in the builder to migrate it to an inline layer.`);
        }
        throw new Error('call_layer step is missing layerKey');
    }

    const stack = ctx.layerStack || [];
    if (stack.includes(step.layerKey)) {
        throw new Error(`Layer recursion detected: ${[...stack, step.layerKey].join(' → ')}`);
    }
    if (stack.length >= MAX_LAYER_DEPTH) {
        throw new Error(`Maximum layer nesting depth (${MAX_LAYER_DEPTH}) exceeded`);
    }

    const layer = (ctx.layers || {})[step.layerKey];
    if (!layer) {
        throw new Error(`Unknown layer "${step.layerKey}" — it does not exist in this automation's layers. Available: ${Object.keys(ctx.layers || {}).join(', ') || '(none)'}.`);
    }
    if (!layer.trigger?.id) throw new Error(`Layer "${layer.title || step.layerKey}" has no input contract`);

    // Mapped inputs resolve against the PARENT runState → synthetic trigger.
    const mappedInputs = coerceLayerInputs(layer, resolveInputs(step.inputs || {}, runState, { allowSecrets: false }), step.id);

    const subState = {
        trigger: { output: cloneRunValue(mappedInputs) },
        steps: {},
        // Shared by REFERENCE with the parent — vars are document-level
        // (root definition), not per-graph, so a layer sees the same vars
        // the parent does.
        vars: runState.vars,
        secrets: runState.secrets || {},
        loop: {},
        parallel: {},
        _templateWarnings: runState._templateWarnings,
        // Same REFERENCE as the parent — handled errors inside the layer
        // count toward the run-level summary/handled_error_count. (execLoop
        // and execParallel preserve the reference implicitly via spread.)
        _handledErrors: runState._handledErrors,
        // Same REFERENCE too: credential mask needles pushed inside the layer
        // must still mask the parent's recorded aggregate output. (Spread
        // copies symbol keys, but this subState is built explicitly.)
        ...sharedRunMarkers(runState),
    };
    // Recorded sub-step ids are namespaced under this call step's own
    // recorded id. When the parent context is suppressed (loop body), the
    // layer's sub-steps stay suppressed too.
    const parentRecord = ctx.stepRecord || { prefix: '', parentStepId: null, suppress: false };
    const subRecord = parentRecord.suppress
        ? { prefix: '', parentStepId: null, suppress: true }
        : {
            prefix: `${parentRecord.prefix || ''}${step.id}/`,
            parentStepId: `${parentRecord.prefix || ''}${step.id}`,
            suppress: false,
        };
    const subCtx = {
        ...ctx,
        definition: layer,
        layerStack: [...stack, step.layerKey],
        stepRecord: subRecord,
    };

    const sub = await runDag(layer, subCtx, subState, mode, dispatchSubStep, { recordSteps: true });

    // Output contract: the layer_output step's resolved fields, else lastOutput.
    const outStep = (layer.steps || []).find(s => s.type === 'layer_output');
    const output = outStep
        ? (subState.steps[outStep.id]?.output ?? sub.lastOutput)
        : sub.lastOutput;
    return { output: output ?? {}, ...skipMarker(sub.skippedReason) };
}

/**
 * Terminal step inside a layer declaring what the layer returns. Resolves
 * its `fields` map exactly like `set` — the resolved object is surfaced to
 * the caller as the layer's output (see execCallLayer).
 */
async function execLayerOutput(step, ctx, runState) {
    const fields = resolveInputs(step.fields || {}, runState, { allowSecrets: false });
    return { output: fields };
}

// ── Steps (reusable building blocks, kind='block') ──────
//
// A `call_block` step invokes an EXTERNAL stored Step (kind='block') by id —
// the global cousin of call_layer. We resolve the Step's PUBLISHED definition
// (publish-to-apply), check the caller may use it, then hydrate it as an
// ephemeral layer and delegate to execCallLayer. That reuse buys cross-Step
// recursion detection, the combined MAX_LAYER_DEPTH cap, sub-step nesting,
// cancellation, timeouts, secret redaction, and handled-error accounting for
// free — and the Step runs under the CALLER's ctx, never the author's.

const BLOCK_EPHEMERAL_PREFIX = '__block_';

/** Can `ctx` (the running user) use this Step row? Owner, or shared into one
 *  of the caller's orgs (and, when group-restricted, a shared group). */
function callerCanUseBlock(row, ctx) {
    if (!row) return false;
    if (row.userId === ctx.userId) return true;
    if (!row.isPublished) return false;
    const orgs = Array.isArray(ctx.userOrgIds) ? ctx.userOrgIds : (ctx.orgId ? [ctx.orgId] : []);
    if (!row.organizationId || !orgs.includes(row.organizationId)) return false;
    const groups = Array.isArray(row.sharedGroups) ? row.sharedGroups : [];
    if (groups.length === 0) return true;
    const myGroups = Array.isArray(ctx.userGroupIds) ? ctx.userGroupIds : [];
    return groups.some(g => myGroups.includes(g));
}

/** Resolve the published definition of a Step for a run, memoised per-run.
 * @param {string} blockId
 *  Throws a typed error if the Step is missing, unpublished, or forbidden. */
async function loadBlockForRun(ctx, blockId) {
    if (!ctx._blockCache) ctx._blockCache = new Map();
    if (ctx._blockCache.has(blockId)) return ctx._blockCache.get(blockId);
    const automationStore = require('../../stores/automationStore');
    const row = await automationStore.getAutomation(blockId).catch((e) => fallback('core/automationRunner/execFlow:loadBlockForRun', e, null));
    if (!row || row.kind !== 'block') {
        /** @type {import('./runnerError.types').RunnerError} */
        const e = new Error(`Step "${blockId}" was deleted or is unavailable.`); e.errorClass = 'block_unavailable'; throw e;
    }
    if (!callerCanUseBlock(row, ctx)) {
        /** @type {import('./runnerError.types').RunnerError} */
        const e = new Error(`You do not have access to Step "${row.title || blockId}".`); e.errorClass = 'block_forbidden'; throw e;
    }
    if (row.publishedVersion == null) {
        /** @type {import('./runnerError.types').RunnerError} */
        const e = new Error(`Step "${row.title || blockId}" has not been published yet.`); e.errorClass = 'block_unpublished'; throw e;
    }
    const def = await automationStore.getVersionDefinition(blockId, row.publishedVersion).catch((e) => fallback('core/automationRunner/execFlow:loadBlockForRun#2', e, null))
        || row.definition; // fall back to the working def if the snapshot is missing
    if (!def || !def.trigger) {
        /** @type {import('./runnerError.types').RunnerError} */
        const e = new Error(`Step "${row.title || blockId}" has no published definition.`); e.errorClass = 'block_unavailable'; throw e;
    }
    const resolved = { def, title: row.title };
    ctx._blockCache.set(blockId, resolved);
    return resolved;
}

async function execCallBlock(step, ctx, runState, mode, dispatchSubStep) {
    if (!step.blockId || typeof step.blockId !== 'string') {
        throw new Error('call_block step is missing blockId');
    }
    const { def } = await loadBlockForRun(ctx, step.blockId);
    // Hydrate the external Step as an ephemeral layer and delegate. A stable
    // ephemeral key per blockId makes execCallLayer's own layerStack catch
    // cross-Step recursion (A→A and A→B→A) and enforce the shared depth cap.
    const ephemeralKey = `${BLOCK_EPHEMERAL_PREFIX}${step.blockId}`;
    const subCtx = { ...ctx, layers: { ...(ctx.layers || {}), [ephemeralKey]: def } };
    return execCallLayer(
        { ...step, type: 'call_layer', layerKey: ephemeralKey },
        subCtx, runState, mode, dispatchSubStep,
    );
}

/**
 * Run a published Step as a one-shot tool (direct/agent chat). Feeds `args`
 * into the Step's layer_input contract (trigger.output.<param>) and returns
 * its layer_output fields.
 *
 * v1: chat-tool exposure is OWNER-ONLY (mirrors agent_call), so the Step runs
 * under the caller's own identity — no cross-identity secret leak. We reuse
 * executeAutomation with a synthetic automation carrying the PUBLISHED
 * definition, so the run is recorded, cancellable, and time-boxed like any
 * other.
 */

module.exports = {
    execParallel, execLoop, buildLinearEdges, execForEachStep,
    execCallLayer, execLayerOutput, callerCanUseBlock, loadBlockForRun, execCallBlock,
};

/**
 * A step as the definition stores it (parsed JSON), with the fields the flow containers read.
 * @typedef {{ id: string, type?: string, branches?: FlowStep[][], failOnAnyBranchError?: boolean,
 *   overRef?: string, itemVar?: string, batchSize?: number|string, maxIterations?: number, body?: FlowStep[],
 *   forEach?: { overRef?: string, itemVar?: string, maxIterations?: number, parents?: unknown, concurrency?: unknown },
 *   retry?: { max: number, backoffMs?: number|string }, layerKey?: string, layerId?: string, blockId?: string,
 *   inputs?: Record<string, unknown>, fields?: Record<string, unknown>, tool?: string, [key: string]: unknown }} FlowStep
 * @typedef {{ trigger?: { id: string, params?: unknown }, steps?: FlowStep[], edges?: import('./runDagGraph').DagEdge[], title?: string,
 *   [key: string]: unknown }} LayerDef
 * @typedef {{ prefix?: string, parentStepId?: string|null, suppress?: boolean }} StepRecord
 * @typedef {{ userId?: string, orgId?: string, userOrgIds?: string[], userGroupIds?: string[],
 *   triggerSynthetic?: boolean, layerStack?: string[], layers?: Record<string, LayerDef>, stepRecord?: StepRecord,
 *   _blockCache?: Map<string, { def: LayerDef, title: string }>, _truncations?: Array<{ stepId: string }>,
 *   [key: string]: unknown }} FlowCtx
 * @typedef {import('./runDagRecord').DagRunState & { loop?: Record<string, unknown>,
 *   parallel?: Record<string, unknown>, _syntheticLoopVars?: Record<string, boolean> }} FlowRunState
 * @typedef {Parameters<typeof runDag>[4]} DispatchSubStep
 * @typedef {{ output?: unknown, dryRunSynthesised?: boolean, toolsWithheld?: string[],
 *   toolsWithheldReasons?: Record<string, string> }} LeafResult
 * @typedef {(step: FlowStep, ctx: FlowCtx, runState: FlowRunState, mode: string) => Promise<LeafResult>} RunLeaf
 */
