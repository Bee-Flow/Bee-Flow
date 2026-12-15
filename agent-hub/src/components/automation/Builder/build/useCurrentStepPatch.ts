import { useCallback, useLayoutEffect, useRef } from 'react';
import { getScopedGraph, setScopedGraph } from '../flow/flowletScope';
import { composeInlineGraph, decomposeInlineGraph, parseInlineId } from '../flow/inlineFlowlets';
import { normalizeDefinitionShape } from '../flow/normalizeDefinition';
import { mergeStepPatchIntoDefinition } from '../flow/switchCaseOps';
import type { InlineSidecar } from '../flow/inlineFlowlets.types';
import type { FlowDefinition, FlowStep } from '../flow/types';
import type { SaveStepPatch } from '../ndv/useStepPatchSave';
import type { UseStepGraphEditsOptions } from './useStepGraphEdits';

type Options = Pick<UseStepGraphEditsOptions, 'rootDef' | 'scopeKey' | 'inlineSidecar' | 'onSaveStep'>;

function currentStep(graph: FlowDefinition, previous: FlowStep) {
    const now = [graph.trigger, ...(graph.triggers || []), ...(graph.steps || [])].find(s => s?.id === previous.id);
    if (!now || now.type !== previous.type || now.kind !== previous.kind) return null;
    return now;
}

function sameContainer(id: string, before: Options['inlineSidecar'], after: InlineSidecar) {
    const { prefix } = parseInlineId(id);
    if (!prefix) return true;
    const original = before.get(prefix);
    const current = after.get(prefix);
    if (!original || !current) return false;
    return original.kind === current.kind && original.layerKey === current.layerKey;
}

/**
 * A drawer flushes on unmount, after React committed the canvas that closed it.
 * Rebuild its original coordinate space (layer, expanded calls, loops) on the
 * current document, so same-id siblings, new edges and positions survive.
 * Never bring back a deleted node or apply a schedule to a replacement trigger.
 */
export default function useCurrentStepPatch({ rootDef, scopeKey, inlineSidecar, onSaveStep }: Options) {
    const latest = useRef({ rootDef, onSaveStep });
    useLayoutEffect(() => { latest.current = { rootDef, onSaveStep }; }, [rootDef, onSaveStep]);

    return useCallback<SaveStepPatch>((previous, patch) => {
        const { rootDef: root, onSaveStep: save } = latest.current;
        const scoped = getScopedGraph(root, scopeKey);
        if (!scoped) return;
        const { graph, sidecar } = composeInlineGraph(scoped, root, new Set(inlineSidecar.keys()), { scopeLayerKey: scopeKey });
        const normalized = normalizeDefinitionShape(graph);
        if (!normalized) return;
        const step = currentStep(normalized, previous);
        if (!step || !sameContainer(step.id, inlineSidecar, sidecar)) return;

        const next = mergeStepPatchIntoDefinition(normalized, step, patch);
        const split = decomposeInlineGraph(next, sidecar);
        const base = setScopedGraph(root, scopeKey, split.graph);
        const whole = Object.keys(split.layerPatches).length
            ? { ...base, layers: { ...base.layers, ...split.layerPatches as Record<string, FlowDefinition> } }
            : base;
        // A queued command and the final form flush may both arrive before
        // the next render. The second one must see the first one as well.
        latest.current.rootDef = whole;
        return save(whole, undefined, null);
    }, [scopeKey, inlineSidecar]);
}
