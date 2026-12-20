/** Resolve exactly the flowlet call the canvas named. Never search by suffix. */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { MAX_LAYER_DEPTH } = nodeRequire('./shared') as { MAX_LAYER_DEPTH: number };
const { HttpError } = nodeRequire('../http/errors') as typeof import('../http/errors.js');
const { resolveInputs } = nodeRequire('../automationModel/bind') as typeof import('../automationModel/bind.js');
const { coerceLayerInputs } = nodeRequire('./layerParams') as typeof import('./layerParams.js');
const { isTruncatedOutput } = nodeRequire('../../stores/automationStore/payloadTruncation') as typeof import('../../stores/automationStore/payloadTruncation.js');

type Step = { id: string; type?: string; layerKey?: string; inputs?: Record<string, unknown>; pinnedOutput?: unknown; params?: unknown };
type Graph = { trigger?: Step; steps?: Step[] };
type Definition = Graph & { layers?: Record<string, Graph> };
type Call = { step: Step; key: string; layer: Graph };
export type LayerTarget = {
    layer: Graph;
    layerKey: string;
    calls: Call[];
    localId: string;
    recordPrefix: string;
    caller: string;
    acceptsLegacy: boolean;
};

const contains = (graph: Graph, id: string) => graph.trigger?.id === id || graph.steps?.some(step => step?.id === id);
const ambiguous = () => new HttpError(409, 'step_id_ambiguous', 'Choose a specific flowlet or the complete call path for this step.');

function lookup(def: Definition, key?: string): Graph | undefined {
    return key && def.layers && Object.hasOwn(def.layers, key) ? def.layers[key] : undefined;
}

function callFor(def: Definition, step?: Step): Call | null {
    if (step?.type !== 'call_layer' || !step.layerKey) return null;
    const layer = lookup(def, step.layerKey);
    return layer ? { step, key: step.layerKey, layer } : null;
}

function namedPath(def: Definition, parts: string[]): Call[] | null {
    if (parts.length > MAX_LAYER_DEPTH || parts.some(part => !part)) return null;
    let graph: Graph = def;
    const path: Call[] = [];
    for (const id of parts) {
        const call = callFor(def, graph.steps?.find(step => step.id === id));
        if (!call || path.some(prior => prior.key === call.key)) return null;
        graph = call.layer;
        path.push(call);
    }
    return path;
}

/** Legacy bare ids may infer a single caller. Stop as soon as there are two. */
function onlyCaller(def: Definition, key: string): Call[] {
    const matches: Call[][] = [];
    const visited = new Map<string, number>();
    const visit = (graph: Graph, path: Call[]) => {
        if (path.length >= MAX_LAYER_DEPTH) return;
        for (const step of graph.steps || []) {
            const call = callFor(def, step);
            if (!call || path.some(prior => prior.key === call.key)) continue;
            const next = [...path, call];
            if (call.key === key) matches.push(next);
            else {
                // A shared DAG may point at the same nested layer through
                // many paths. Two visits can already establish ambiguity.
                const count = visited.get(call.key) || 0;
                if (count < 2) {
                    visited.set(call.key, count + 1);
                    visit(call.layer, next);
                }
            }
            if (matches.length > 1) throw ambiguous();
        }
    };
    visit(def, []);
    return matches[0] || [];
}

function bareLayer(def: Definition, localId: string) {
    const layers = def.layers || {};
    const matches = Object.keys(layers).filter(key => contains(layers[key], localId));
    if (matches.length > 1) throw ambiguous();
    return matches[0];
}

/** An explicit layerKey with no call prefix means a detached flowlet test. */
export function layerTarget(def: Definition, id: string, requested?: string | null): LayerTarget | null {
    const parts = id.split('/');
    const localId = parts.pop();
    if (!localId) return null;
    const path = namedPath(def, parts);
    if (!path) return null;
    const layerKey = path.at(-1)?.key || requested || bareLayer(def, localId);
    if (!layerKey || (requested && requested !== layerKey)) return null;
    const layer = lookup(def, layerKey);
    if (!layer || !contains(layer, localId)) return null;
    const calls = path.length || requested ? path : onlyCaller(def, layerKey);
    return {
        layer, layerKey, calls, localId,
        caller: calls.map(call => call.step.id).join('/'),
        recordPrefix: parts.length ? parts.join('/') + '/' : '',
        acceptsLegacy: !requested && !path.length,
    };
}

type Scope = { layerKey: string; caller: string; rootStepId: string | null };
type Run = { id: string; triggerPayload?: unknown; profile?: { layerScope?: Scope } | null };
type Row = { stepId?: string; stepType?: string; parentStepId?: string | null; input?: unknown; output?: unknown; status?: string; attempts?: number };
type History = { runsWindow: Run[]; stepsByRun: Map<string, Row[]> };

export function sameLayer(scope: Scope, target: LayerTarget) {
    return scope.layerKey === target.layerKey && scope.caller === target.caller;
}

/** Old bare partial rows are usable only when their graph is unambiguous. */
export function layerReplayKey(def: Definition, target: LayerTarget, row: Row, run?: Run) {
    const scope = run?.profile?.layerScope;
    if (!row.stepId || (scope && !sameLayer(scope, target))) return null;
    if (row.parentStepId) {
        if (row.parentStepId !== target.caller || !row.stepId.startsWith(target.caller + '/')) return null;
        return row.stepId.slice(target.caller.length + 1);
    }
    if (scope) return row.stepId;
    if (!target.acceptsLegacy || contains(def, row.stepId)) return null;
    const localId = row.stepId;
    const other = Object.entries(def.layers || {}).some(([key, layer]) => key !== target.layerKey && contains(layer, localId));
    return other ? null : row.stepId;
}

function latest(rows: Row[], id: string): Row | undefined {
    let last: Row | undefined;
    for (const row of rows) {
        if (row.stepId === id && (!last || (row.attempts ?? 1) >= (last.attempts ?? 1))) last = row;
    }
    return last;
}

export function recordedLayerInput(target: LayerTarget, history: History) {
    for (const run of history.runsWindow) {
        const scope = run.profile?.layerScope;
        if (scope && sameLayer(scope, target)) return run.triggerPayload ?? {};
        if (!target.caller || scope) continue;
        const row = latest(history.stepsByRun.get(run.id) || [], target.caller);
        if (row?.stepType !== 'call_layer') continue;
        if (isTruncatedOutput(row.input)) throw new HttpError(409, 'layer_input_unavailable', 'The recorded flowlet input is incomplete. Choose a different run.');
        if (row.input != null) return coerceLayerInputs(target.layer, row.input as Record<string, unknown>, target.caller);
    }
    return null;
}

/** When no call was recorded, resolve the same mappings as execCallLayer,
 * without running parent actions. Child bindings see only local step ids. */
export function mappedLayerInput(def: Definition, target: LayerTarget, history: History, payload: unknown, vars: Record<string, unknown>) {
    if (!target.calls.length) return null;
    let graph: Graph = def;
    let prefix = '';
    let output = payload;
    for (const call of target.calls) {
        const steps: Record<string, { output: unknown }> = {};
        for (const step of graph.steps || []) {
            const prior = priorOutput(history, prefix + step.id);
            if (step.pinnedOutput != null || prior != null) steps[step.id] = { output: step.pinnedOutput ?? prior };
        }
        const inputs = resolveInputs(call.step.inputs || {}, { trigger: { output }, steps, vars }, { allowSecrets: false });
        output = coerceLayerInputs(call.layer, inputs, call.step.id);
        prefix += call.step.id + '/';
        graph = call.layer;
    }
    return output;
}

function priorOutput(history: History, id: string) {
    for (const run of history.runsWindow) {
        if (run.profile?.layerScope) continue;
        const row = latest(history.stepsByRun.get(run.id) || [], id);
        if (row) return row.status === 'success' && !isTruncatedOutput(row.output) ? row.output : null;
    }
    return null;
}
