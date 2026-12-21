// @typecheck
/**
 * All partial runs use the same plan. The live path is deliberately an upper
 * bound: a condition may turn off a branch, never turn on an unreviewed one.
 */
const { timingSafeEqual } = require('node:crypto');
const { buildAdjacency } = require('./shared');
const { reachableFrom, ancestorsOf, descendantsOf } = require('./runDagGraph');
const { withReplayStale } = require('./replaySeeding');
const { canonicalHash } = require('./recordedReads.mts');
const { stepEffect } = require('../automationModel/stepEffect');
const { HttpError } = require('../http/errors');

const simulated = step => !!step.disabled || step.pinnedOutput != null;

/** A container authorises its child actions by name, including nested calls. */
function childrenOf(step, layers, seen) {
    if (step.type === 'loop') return step.body || [];
    if (step.type === 'parallel') return (step.branches || []).flat();
    if (step.type !== 'call_layer') return null;
    if (seen.has(step.layerKey)) return [];
    return layers?.[step.layerKey]?.steps || [];
}

function noteEffects(step, prefix, plan, layers, seen = new Set()) {
    const stepId = prefix + step.id;
    if (simulated(step)) {
        plan.simulated.push(stepId);
        return;
    }
    const children = childrenOf(step, layers, seen);
    if (children) {
        const path = step.type === 'call_layer' ? new Set([...seen, step.layerKey]) : seen;
        for (const child of children) noteEffects(child, stepId + '/', plan, layers, path);
        return;
    }
    const effect = stepEffect(step, { layers });
    if (effect === 'reads') return;
    plan.sideEffects.push({
        stepId, type: step.type, effect,
        tool: typeof step.tool === 'string' ? step.tool : null,
        label: typeof step.label === 'string' ? step.label : null,
    });
}

function inPlan(step, { targetId, mode, ancestors, descendants, replayState }) {
    if (!step?.id || step.type === 'note') return false;
    if (step.id === targetId || descendants.has(step.id)) return true;
    if (!ancestors.has(step.id)) return false;
    const data = replayState[step.id];
    return mode === 'upTo' || simulated(step) || !(data?.output != null || data?.status === 'handled_error');
}

/**
 * Execute the target, its reachable prerequisites without replay data and,
 * only for "from", its descendants. "upTo" deliberately replays no data.
 * Pinned and disabled steps still supply their synthetic outputs to the DAG.
 * @param {{ trigger?: any, triggers?: any[], steps?: any[], edges?: any[], layers?: any }} graph
 * @param {{ targetId: string, mode: 'only'|'from'|'upTo', rootStepId?: string|null, replayState?: Record<string, any>, prefix?: string }} q
 */
function planPartialExecution(graph, { targetId, mode, rootStepId = null, replayState = {}, prefix = '' }) {
    const { adj, incoming } = buildAdjacency(graph);
    const reachable = reachableFrom(adj, rootStepId || graph.trigger?.id);
    const ancestors = ancestorsOf(incoming, targetId, reachable);
    const descendants = mode === 'from' ? descendantsOf(adj, targetId) : new Set();
    const plan = { willExecute: [], missingUpstream: [], sideEffects: [], simulated: [] };
    for (const step of graph.steps || []) {
        if (!inPlan(step, { targetId, mode, ancestors, descendants, replayState })) continue;
        noteEffects(step, prefix, plan, graph.layers);
        if (simulated(step)) continue;
        plan.willExecute.push(step.id);
        if (ancestors.has(step.id)) plan.missingUpstream.push(step.id);
    }
    return plan;
}

function seedOptions({ seedRunId = null, allowLiveUpstream = false, confirmSideEffects = false, planOnly = false, planToken = null } = {}, mode = undefined) {
    if (seedRunId && mode === 'upTo') {
        throw new HttpError(400, 'seed_mode_unsupported', 'Taking the inputs of a chosen run works with mode "only" or "from".');
    }
    return { seedRunId: seedRunId || null, allowLiveUpstream: !!allowLiveUpstream, confirmSideEffects: !!confirmSideEffects, planOnly: !!planOnly, planToken };
}

/**
 * The token ties consent to exactly this draft, viewer, call site, mode and
 * set of inputs. A retry regenerates the plan from the store before comparing
 * it. Never send these inputs, or the definition itself, in a refusal.
 */
function describePlan(plan, seedRun, staleFrom, automation, opts) {
    const planToken = canonicalHash({
        automationId: automation.id, version: automation.version, definition: automation.definition,
        viewer: opts.startedByUserId, scope: opts.partial, prefix: opts.stepRecord?.prefix,
        root: opts.rootStepId, payload: opts.triggerPayload, loop: opts.loopVars,
        parent: opts.parentRunId, replay: opts.replayState, plan,
    });
    return {
        seedRunId: seedRun?.id || null,
        seedRunVersion: seedRun?.version ?? null,
        seedRunStartedAt: seedRun?.startedAt || null,
        ...plan, planToken,
        requiresConfirm: plan.sideEffects.length > 0,
        replayStale: Object.entries(staleFrom || {}).map(([stepId, version]) => ({ stepId, version })),
    };
}

/** A trigger alone has no side effects and cannot authorise another plan. */
function emptyPlan(seed) {
    return { seedRunId: seed.seedRunId, seedRunVersion: null, seedRunStartedAt: null, willExecute: [], missingUpstream: [],
        sideEffects: [], simulated: [], requiresConfirm: false, replayStale: [], planToken: null };
}

function matchesPlan(provided, expected) {
    if (typeof provided !== 'string' || typeof expected !== 'string') return false;
    const value = Buffer.from(provided);
    const current = Buffer.from(expected);
    return value.length === current.length && timingSafeEqual(value, current);
}

function enforcePlan(plan, seed) {
    if (seed.seedRunId && plan.missingUpstream.length && !seed.allowLiveUpstream) {
        throw new HttpError(409, 'seed_missing_upstream',
            'The chosen run has no recorded output for some steps this one needs. Allow them to run live, or pick another run.',
            { stepIds: plan.missingUpstream });
    }
    if (!plan.sideEffects.length || (seed.confirmSideEffects && matchesPlan(seed.planToken, plan.planToken))) return;
    throw new HttpError(409, 'side_effects_need_confirm',
        'These steps will send messages or write data. Review the current plan and confirm to continue.',
        { steps: plan.sideEffects, missingUpstream: plan.missingUpstream, simulated: plan.simulated,
            willExecute: plan.willExecute, planToken: plan.planToken });
}

async function executePartial(execute, automation, opts, { seed, plan, staleFrom, seedRun, replaySource = null }) {
    if (!plan) throw new HttpError(409, 'partial_plan_missing', 'The execution plan is unavailable. Try again.');
    const rerunPlan = describePlan(plan, seed.seedRunId ? seedRun : null, staleFrom, automation, opts);
    if (seed.planOnly) return { rerunPlan };
    enforcePlan(rerunPlan, seed);
    // Disabled and pinned steps still dispatch through pinnedOrDisabled so
    // their outputs and statuses reach the next step and the inspector.
    const liveStepIds = [...plan.willExecute, ...automation.definition.steps.filter(simulated).map(s => s.id)];
    let run = withReplayStale(await execute(automation, { ...opts, liveStepIds }), staleFrom);
    if (run && replaySource) run = { ...run, replaySource };
    return seed.seedRunId && run ? { ...run, rerunPlan } : run;
}

/** List every possible write, even on a conditional branch not taken by the preview. */
function wholeRunEffects(graph) {
    const plan = { sideEffects: [], simulated: [] };
    for (const step of graph.steps || []) {
        if (step.type !== 'note') noteEffects(step, '', plan, graph.layers);
    }
    return plan.sideEffects;
}

module.exports = { matchesPlan, wholeRunEffects, planPartialExecution, seedOptions, emptyPlan, enforcePlan, executePartial };

/**
 * @typedef {ReturnType<typeof planPartialExecution>} PartialPlan
 * @typedef {ReturnType<typeof seedOptions>} SeedOptions
 * @typedef {ReturnType<typeof describePlan>} RerunPlan
 * @typedef {Awaited<ReturnType<typeof import('./replaySeeding').seedReplayState>>['runsWindow'][number]} SeedRun
 */
