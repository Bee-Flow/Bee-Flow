/**
 * Partial runs — the canvas's "Execute step", "retry from step" and "run up to
 * here" (extracted verbatim from automationRunner.js).
 *
 * Each mode seeds a synthetic replayState from recent live runs and current pins
 * and then calls executeAutomation with the matching partial-execution flag.
 * The TRIGGER's own pinned sample is resolved through executeAutomation's
 * resolveTriggerPayload — except in the two branches here that synthesize a run
 * without calling it (▶ on the root trigger, ▶ on a flowlet input), which apply
 * the same rule themselves rather than reimplementing it.
 * Steps that are not nodes of the root DAG get their own entry points: one for a
 * node inside a LOOP BODY, one for a node inside a flowlet/layer.
 *
 * An automation managed by a Solution stage (D17) is partially run on its LIVE
 * copy: runPartial swaps the definition once, up front, through
 * automationForRun({ managed: true }), and refuses (409
 * managed_part_not_deployed) when there is no live copy. Every branch below
 * reads `automation.definition` after that swap. `vars` are the automation's own
 * with the project's Solution variable values over them (stageVars.js).
 */
// @typecheck
const automationStore = require('../../stores/automationStore');
const { buildLinearEdges } = require('./engine');
const { getSeedRun, seedReplayState } = require('./replaySeeding');
const { planPartialExecution, seedOptions, emptyPlan, executePartial: runSeeded } = require('./partialRunPlan');
const execution = require('./execution');
const { automationForRun } = require('./definitionForRun');
const { runTriggerOnly } = require('./partialTriggerRun');
// How a root partial run enters: which trigger, and with which payload (RM-8).
const { replayedTriggerPayload, enteredTriggerOf, rootReaching, reachesStep, sampleForEntry } = require('./partialRunEntry.mts');
const { layerTarget, sameLayer, layerReplayKey, mappedLayerInput, recordedLayerInput } = require('./partialLayer.mts');
const { matchingTrigger } = require('./selectedEntry.mts');
const { runVarsFor, isManagedAutomation } = require('./stageVars');
const { HttpError } = require('../http/errors');

// The init seam for what a partial run hands its synthetic to and seeds its
// replay from. Production never sets it; a test captures the synthetic here
// instead of replacing a module.
const defaultDeps = {
    executeAutomation: (/** @type {Parameters<typeof execution.executeAutomation>} */ ...a) => execution.executeAutomation(...a),
    seedReplayState: (...a) => seedReplayState(...a),
};
let deps = defaultDeps;

/** Swap the executor / replay seeding (tests). Returns a restore function. */
function configurePartialRuns(overrides = {}) {
    const previous = deps;
    deps = { ...deps, ...overrides };
    return () => { deps = previous; };
}
const executeAutomation = (/** @type {Parameters<typeof execution.executeAutomation>} */ ...a) => deps.executeAutomation(...a);
const executePartial = (automation, opts, ctx) => runSeeded(executeAutomation, automation, opts, ctx);

function invalidEntry() {
    return new HttpError(409, 'seed_trigger_changed',
        'The original trigger is unavailable or no longer reaches this step. Choose a different run or trigger.');
}

/** Validate the source run before looking at its payload or any sub-step. */
async function selectedRoot(automation, run, layer) {
    const scope = run.profile?.layerScope;
    if (scope && (!layer || !sameLayer(scope, layer))) throw invalidEntry();
    if (layer && !layer.caller) {
        if (!scope) throw invalidEntry();
        return null;
    }
    const current = automation.definition;
    const sourceId = scope ? scope.rootStepId : run.rootStepId;
    const historical = run.version !== automation.version && typeof automationStore.getVersionDefinition === 'function'
        ? await automationStore.getVersionDefinition(automation.id, run.version) : null;
    const id = matchingTrigger(historical || current, current, sourceId);
    if (!id) throw invalidEntry();
    return id;
}

function historyMatches(run, { layer, rootId, primaryId }) {
    const scope = run.profile?.layerScope;
    if (scope) return !!layer && sameLayer(scope, layer) && scope.rootStepId === rootId;
    if (layer && !layer.caller) return false;
    return (run.rootStepId || primaryId) === rootId;
}

/** Root, loop and flowlet replay all use this same choice of input and history. */
async function partialEntry(automation, stepId, options, layer = null) {
    const { seed, startedByUserId, rootStepId, triggerPayload } = options;
    const def = automation.definition;
    const primaryId = def.trigger?.id;
    const lookup = { viewerUserId: startedByUserId, seedRunId: seed.seedRunId };
    const selectedRun = seed.seedRunId ? await getSeedRun(automation.id, lookup) : null;
    const selected = selectedRun ? await selectedRoot(automation, selectedRun, layer) : rootStepId;
    if (stepId && selected && !reachesStep(def, selected, stepId)) throw invalidEntry();
    const rootId = stepId ? selected || rootReaching(def, stepId) || primaryId : null;
    const root = rootId === primaryId ? null : rootId;
    const includeRun = run => historyMatches(run, { layer, rootId, primaryId });
    const sample = sampleForEntry(def, triggerPayload, root, rootStepId);
    const enteredTrigger = enteredTriggerOf(def, root);
    return {
        root, rootId, selectedRun, enteredTrigger, sample,
        history: { ...lookup, selectedRun, includeRun },
        replayed: runsWindow => replayedTriggerPayload({ runsWindow, triggerPayload: sample, seedRunId: seed.seedRunId, enteredTrigger }),
    };
}

/**
 * Locate a step that lives inside a LOOP BODY.
 *
 * A loop's `body[]` holds ordinary steps that are not nodes of the root DAG. The
 * builder draws them inside the container and gives each one the runtime's own
 * namespaced id — `<loopId>/<stepId>`, nesting for a loop in a loop (see
 * flow/inlineFlowlets.js) — and the ▶ / Execute button posts exactly that. The
 * root lookup therefore never finds them, which is what answered
 * "step lp1/s4 not found in definition" on every attempt to run one.
 *
 * Returns `{ chain, prefix, localId, body }` — `chain` is the loop steps from
 * OUTERMOST to innermost, which is the order their item variables have to be
 * resolved in (an inner loop's source may be a field of the outer item).
 * @param {string} stepId
 */
function findStepInLoopBody(def, stepId) {
    const parts = String(stepId || '').split('/');
    if (parts.length < 2 || parts.some(p => !p)) return null;
    const localId = parts[parts.length - 1];
    let steps = Array.isArray(def?.steps) ? def.steps : [];
    const chain = [];
    for (const seg of parts.slice(0, -1)) {
        const owner = steps.find(s => s?.id === seg);
        if (!owner || owner.type !== 'loop') return null;
        chain.push(owner);
        steps = Array.isArray(owner.body) ? owner.body : [];
    }
    if (!steps.some(s => s?.id === localId)) return null;
    return { chain, prefix: `${parts.slice(0, -1).join('/')}/`, localId, body: steps };
}

/**
 * All partial executions honour the same pins. False, zero and empty
 * strings are legitimate outputs. A pin supersedes the old run version.
 * @param {DefStep[]} steps
 * @param {Record<string, unknown>} replayState
 * @param {Record<string, unknown>} staleFrom
 */
function applyPinnedOutputs(steps, replayState, staleFrom) {
    for (const step of steps) {
        if (step?.pinnedOutput == null) continue;
        replayState[step.id] = { output: step.pinnedOutput, status: 'success' };
        delete staleFrom[step.id];
    }
}

/** Cheap heuristic: does anything in these steps bind a `loop.<var>` value? */
function _referencesLoopVar(steps) {
    try { return /\bloop\.[A-Za-z_]/.test(JSON.stringify(steps || [])); }
    catch (_) { return true; } // unstringifiable → assume it does, and say so
}

/**
 * "Execute step" / "retry from step" / "run up to here" for a node that lives
 * inside a LOOP BODY.
 *
 * A body step's whole context is the iteration it runs in, so this reconstructs
 * ONE iteration — the first — and runs the target inside it:
 *
 *   - The body becomes the top-level DAG (linear, brancher-aware: the same
 *     `buildLinearEdges` the runtime chains a real iteration with), entered from
 *     a synthetic root, so 'from'/'upTo' walk the body in the order it runs in.
 *   - `loop.<itemVar>` is seeded from the loop's own `overRef` resolved against
 *     the replayed/pinned upstream — the first item, or the first batch when the
 *     loop is batched, exactly as execLoop binds it. Nested loops are resolved
 *     outermost-first so an inner source that reads the outer item works.
 *   - Everything OUTSIDE the loop (root steps, the trigger payload) is replayed
 *     from recent live runs and current pins. It is not re-executed: a body step
 *     is one link of an iteration, and re-running the parent flow to reach it
 *     would be a different (and much more expensive) request than the one made.
 *
 * Recorded under the namespaced id the canvas asked for (`<loopId>/<stepId>`,
 * parent_step_id = the loop) so the inspector finds the row for the node the
 * user clicked, and so the root partial-run seeding keeps ignoring it (it filters
 * out rows that carry a parent).
 */
async function runPartialInLoopBody(automation, { chain, prefix, localId, body }, options) {
    const { mode, triggerKind, startedByUserId, seed, onRunCreated, startRequestId } = options;
    const entry = await partialEntry(automation, chain[0].id, options);
    const def = automation.definition || {};
    const rootStepIds = new Set((def.steps || []).map(s => s?.id).filter(Boolean));
    const bodyStepIds = new Set(body.map(s => s?.id).filter(Boolean));

    const { replayState, staleFrom, runsWindow, parentRunId } = await deps.seedReplayState(
        automation.id,
        automation.version,
        (row) => {
            if (typeof row.stepId !== 'string') return null;
            if (row.parentStepId) {
                // Sub-step row. Only THIS container's own body rows (written by a
                // previous ▶ Execute in it) replay, under their bare id.
                if (!row.stepId.startsWith(prefix)) return null;
                const subId = row.stepId.slice(prefix.length);
                return bodyStepIds.has(subId) ? subId : null;
            }
            return rootStepIds.has(row.stepId) ? row.stepId : null;
        },
        entry.history,
    );
    // Pins win over history — on the steps around the loop and inside the body.
    applyPinnedOutputs([...(def.steps || []), ...body], replayState, staleFrom);

    const payload = execution.resolveTriggerPayload({
        trigger: entry.enteredTrigger, triggerPayload: entry.replayed(runsWindow).payload, triggerKind, mode: 'live',
    });
    const runVars = await runVarsFor(automation);

    // ── rebuild the iteration ──
    const { walkPath } = require('../automationModel/bind');
    const loopVars = {};
    let unresolved = null;
    for (const lp of chain) {
        const list = walkPath(lp.overRef, {
            trigger: { output: payload || {} },
            steps: replayState,
            vars: runVars,
            loop: { ...loopVars },
        });
        if (!Array.isArray(list) || list.length === 0) { unresolved = lp; break; }
        const batchSize = Math.max(1, Number(lp.batchSize) || 1);
        loopVars[lp.itemVar || 'item'] = batchSize === 1 ? list[0] : list.slice(0, batchSize);
        loopVars._index = 0;
    }
    // Running a body step with no item is running it wrong — it would fail on
    // whatever the item was supposed to fill in, and the error would point at
    // the wrong thing. Say what is actually missing instead.
    if (unresolved && _referencesLoopVar(mode === 'only' ? body.filter(s => s?.id === localId) : body)) {
        const src = unresolved.overRef || 'its source list';
        throw new Error(`This step runs once per item, and there are no items yet: ${src} has no data. Run the steps before the loop first (or pin their output), then try again.`);
    }

    // Enter through the source trigger so a following partial execution
    // can recognise the same history and bindings see its real metadata.
    const ROOT_ID = bodyStepIds.has(entry.rootId) ? '__loop_body_root__' : entry.rootId;
    const syntheticAutomation = {
        ...automation,
        definition: {
            trigger: { ...entry.enteredTrigger, id: ROOT_ID },
            steps: body,
            edges: buildLinearEdges(body, ROOT_ID),
            // Keep flowlets called from the body resolvable, and document vars visible.
            layers: def.layers || {},
            vars: runVars,
            // The run policy rides along: a partial run is a run, and
            // runPolicy.connections must still narrow whose connections it uses.
            ...(def.runPolicy ? { runPolicy: def.runPolicy } : {}),
        },
    };

    const opts = {
        triggerKind,
        triggerPayload: payload,
        mode: 'live',
        startedByUserId,
        parentRunId,
        replayState,
        loopVars,
        stepRecord: { prefix, parentStepId: prefix.slice(0, -1), suppress: false },
        // Profile scope; no stop bound (a resume has no synthetic definition).
        partial: { mode, targetStepId: localId, scope: /** @type {'loop'} */ ('loop') },
        onRunCreated, startRequestId, ...boundFor(mode, localId, false),
    };
    if (mode === 'upTo') {
        // "Run up to here" inside a body means the body steps BEFORE the target
        // execute for real. Only their replay is dropped: the context outside the
        // loop must stay replayed, or the iteration itself can't be rebuilt.
        for (const id of bodyStepIds) { delete opts.replayState[id]; delete staleFrom[id]; }
    }

    const plan = planPartialExecution(syntheticAutomation.definition, { targetId: localId, mode, replayState, prefix });
    return executePartial(syntheticAutomation, opts, { seed, plan, staleFrom, seedRun: runsWindow?.[0] });
}

/** Resolve a flowlet's actual input contract, never a sibling call's input. */
function layerInputFor(target, entry, history, { def, vars, triggerKind }) {
    const trigger = target.layer.trigger;
    const pin = execution.resolveTriggerPayload({ trigger, triggerKind, mode: 'live' });
    if (!entry.selectedRun && entry.sample != null) return entry.sample;
    if (!entry.selectedRun && pin != null) return pin;
    const stored = recordedLayerInput(target, history);
    if (stored != null) return stored;
    const source = entry.selectedRun?.triggerPayload ?? entry.enteredTrigger?.pinnedOutput ?? history.runsWindow?.[0]?.triggerPayload;
    return mappedLayerInput(def, target, history, source || {}, vars) ?? pin ?? {};
}

async function runPartialInLayer(automation, target, options) {
    const { mode, triggerKind, startedByUserId, seed, onRunCreated, startRequestId } = options;
    const { layer, layerKey, localId: stepId, recordPrefix, caller } = target;
    const entry = await partialEntry(automation, target.calls[0]?.step.id, options, target);
    const def = automation.definition;
    const layerStepIds = new Set((layer.steps || []).map(s => s.id));
    const history = await deps.seedReplayState(automation.id, automation.version, (row, run) => {
        const id = layerReplayKey(def, target, row, run);
        return layerStepIds.has(id) ? id : null;
    }, entry.history);
    const { replayState, staleFrom, runsWindow, parentRunId } = history;
    const vars = await runVarsFor(automation, { definition: { vars: def.vars || layer.vars || {} } });
    const layerInput = layerInputFor(target, entry, history, { def, vars, triggerKind });
    const layerScope = { layerKey, caller, rootStepId: entry.rootId };
    const isLayerTrigger = layer.trigger?.id === stepId;
    const stepRecord = recordPrefix ? { prefix: recordPrefix, parentStepId: caller, suppress: false } : null;
    if (isLayerTrigger && mode !== 'from') {
        if (seed.planOnly) return { rerunPlan: emptyPlan(seed) };
        return runTriggerOnly({
            automation, triggerId: stepId, triggerNode: layer.trigger, triggerPayload: layerInput, triggerKind,
            startedByUserId, startRequestId, stepRecord, layerScope, parentRunId,
        });
    }

    applyPinnedOutputs(layer.steps || [], replayState, staleFrom);
    const syntheticAutomation = {
        ...automation,
        definition: { ...layer, layers: def.layers || {}, vars, ...(def.runPolicy ? { runPolicy: def.runPolicy } : {}) },
    };
    const opts = {
        triggerKind, triggerPayload: layerInput, mode: 'live', startedByUserId, parentRunId, stepRecord,
        partial: { mode, targetStepId: stepId, scope: 'layer', layerScope },
        onRunCreated, startRequestId, ...boundFor(mode, stepId, isLayerTrigger),
        ...(mode === 'upTo' ? {} : { replayState }),
    };
    const plan = planPartialExecution(syntheticAutomation.definition, { targetId: stepId, mode, replayState, prefix: recordPrefix });
    return executePartial(syntheticAutomation, opts, { seed, plan, staleFrom: mode === 'upTo' ? null : staleFrom, seedRun: runsWindow?.[0] });
}

function boundFor(mode, stepId, isTrigger) {
    if (isTrigger) return {};
    if (mode === 'from') return { fromStepId: stepId };
    if (mode === 'upTo') return { untilStepId: stepId };
    return { onlyStepId: stepId };
}

/**
 * The automation a partial run works on. Unmanaged: the row as given (a partial
 * run is a builder's test of the working copy, decided by executeAutomation).
 * Managed by a Solution stage (D17): its live copy with the live settings,
 * chosen HERE because every branch below reads `automation.definition`
 * directly and builds synthetics from it; throws managed_part_not_deployed
 * (409) when there is no live copy. The result carries `runsLiveVersion`, so
 * executeAutomation keeps the synthetic definitions built from it.
 * @param {string} triggerKind
 */
async function forPartialRun(automation, triggerKind) {
    if (!await isManagedAutomation(automation)) return automation;
    return automationForRun(automation, { mode: 'live', triggerKind, isTest: true, managed: true });
}

/** Execute or preview a step, a bounded prefix, or the tail starting here. */
async function runPartial(automation, stepId, input = {}) {
    if (!stepId) throw new Error('runPartial: stepId is required');
    const { mode = 'only', triggerKind = 'manual', layerKey = null } = input;
    if (!['only', 'from', 'upTo'].includes(mode)) throw new Error('runPartial: unknown mode "' + mode + '"');
    const seed = seedOptions(input, mode);
    const options = { ...input, mode, triggerKind, seed };
    automation = await forPartialRun(automation, triggerKind);
    const def = automation.definition || {};
    const triggerNode = [def.trigger, ...(def.triggers || [])].find(t => t?.id === stepId);
    if (!layerKey && (triggerNode || def.steps?.some(s => s.id === stepId))) {
        return runPartialAtRoot(automation, stepId, triggerNode, options);
    }
    const inLoop = !layerKey && findStepInLoopBody(def, stepId);
    if (inLoop) return runPartialInLoopBody(automation, inLoop, options);
    const target = layerTarget(def, stepId, layerKey);
    if (target) return runPartialInLayer(automation, target, options);
    throw new HttpError(404, 'step_not_found', 'Step not found in this automation.');
}

async function runPartialAtRoot(automation, stepId, triggerNode, options) {
    const { mode, triggerKind, startedByUserId = null, seed, onRunCreated, startRequestId } = options;
    const def = automation.definition;
    const entry = await partialEntry(automation, stepId, options);
    if (triggerNode && mode !== 'from') {
        if (seed.planOnly) return { rerunPlan: emptyPlan(seed) };
        return runTriggerOnly({
            automation, triggerId: stepId, triggerNode, triggerKind, startedByUserId, startRequestId,
            triggerPayload: entry.selectedRun ? entry.selectedRun.triggerPayload ?? {} : entry.sample,
        });
    }

    // "upTo" always dispatches its own prerequisites. Only the matching
    // trigger payload can be reused, never old outputs or an unrelated pin.
    const { replayState, staleFrom, runsWindow, parentRunId, seedRows } = await deps.seedReplayState(
        automation.id, automation.version, row => row.parentStepId ? null : row.stepId,
        { ...entry.history, triggerOnly: mode === 'upTo' },
    );
    if (mode !== 'upTo') applyPinnedOutputs(def.steps || [], replayState, staleFrom);
    const replayed = entry.replayed(runsWindow);
    const opts = {
        triggerKind, triggerPayload: replayed.payload, mode: 'live', rootStepId: entry.root,
        startedByUserId, onRunCreated, startRequestId,
        ...(mode === 'upTo' ? { seedRows: [] } : { replayState, parentRunId, seedRows }),
        partial: { mode, targetStepId: triggerNode ? null : stepId, scope: 'root' },
        ...boundFor(mode, stepId, !!triggerNode),
    };
    const plan = planPartialExecution(def, { targetId: stepId, mode, rootStepId: entry.root, replayState });
    return executePartial(automation, opts, { seed, plan, staleFrom, seedRun: runsWindow?.[0], replaySource: replayed.source });
}

/**
 * What re-running `stepId` from the chosen run would do, without running it: the
 * same seeding and the same plan runPartial enforces. Throws the same 404 / 409
 * for a seed run that is not usable; never the confirm refusals (it reports them).
 * @param {string} stepId
 */
async function planPartialRun(automation, stepId, opts = {}) {
    const planned = await runPartial(automation, stepId, { ...opts, planOnly: true });
    return planned.rerunPlan;
}

module.exports = { runPartial, planPartialRun, configurePartialRuns };

/**
 * @typedef {import('./runSetup').RunAutomation} RunAutomation
 * @typedef {import('./execution').ExecuteOptions} ExecuteOptions
 * @typedef {import('./partialRunPlan').SeedOptions} SeedOptions
 * @typedef {'only' | 'from' | 'upTo'} PartialMode
 * @typedef {{ id: string, type?: string, pinnedOutput?: unknown, body?: DefStep[], overRef?: string,
 *   batchSize?: number | string, itemVar?: string, layerKey?: string, [key: string]: unknown }} DefStep
 * @typedef {{ trigger?: DefStep, steps?: DefStep[], edges?: Array<{ from?: string, to?: string }>,
 *   vars?: Record<string, unknown>, [key: string]: unknown }} DefLayer
 */
