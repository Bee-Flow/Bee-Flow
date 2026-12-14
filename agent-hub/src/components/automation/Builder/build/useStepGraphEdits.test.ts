import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useStepGraphEdits from './useStepGraphEdits';
import { composeInlineGraph } from '../flow/inlineFlowlets';
import type { FlowDefinition } from '../flow/types';

const trigger = { id: 'start', type: 'trigger', kind: 'schedule' };
const step = { id: 'n1', type: 'set', label: 'Rename me', position: { x: 0, y: 1 } };
const original = { trigger, steps: [step], edges: [{ from: trigger.id, to: step.id }] };
const added = { id: 'n2', type: 'ai_step' };
const expanded = {
    ...original, steps: [{ ...step, disabled: true, position: { x: 9, y: 7 } }, added],
    edges: [...original.edges, { from: step.id, to: added.id }],
};

function drawer(root: FlowDefinition, expandedIds: string[] = [], scopeKey: string | null = null) {
    const onSaveStep = vi.fn();
    const hook = renderHook(({ definition, ids, scope }: { definition: FlowDefinition; ids: string[]; scope: string | null }) => {
        const scoped = scope ? definition.layers?.[scope] : definition;
        const { graph, sidecar } = composeInlineGraph(scoped, definition, new Set(ids), { scopeLayerKey: scope });
        return useStepGraphEdits({
            rootDef: definition, scopeKey: scope, flatDef: graph || null, inlineSidecar: sidecar,
            running: false, onSaveStep, t: (_k, fallback) => String(fallback),
        });
    }, { initialProps: { definition: root, ids: expandedIds, scope: scopeKey } });
    // A closing form's effect keeps this callback from the last render
    // before the user selected a different node.
    const flush = hook.result.current.onPatchStep;
    return { flush, onSaveStep, render: (definition: FlowDefinition) => hook.rerender({ definition, ids: [], scope: null }) };
}

describe('Settings flushed when an edit changes the canvas', () => {
    it('retains inserted nodes and connections, positions and switches changed after the form opened', () => {
        const { flush, onSaveStep, render } = drawer(original);
        render(expanded);
        flush(step, { label: 'New name' });
        expect(onSaveStep.mock.calls[0][0]).toEqual({ ...expanded, steps: [{ ...expanded.steps[0], label: 'New name' }, added] });
    });

    it('does not restore a deleted step or rewrite a replaced trigger with its old settings', () => {
        const { flush, onSaveStep, render } = drawer(original);
        render({ trigger: { ...trigger, kind: 'manual' }, steps: [], edges: [] });
        flush(step, { label: 'New name' });
        flush(trigger, { schedule: { cron: '0 7 * * *' } });
        expect(onSaveStep).not.toHaveBeenCalled();
    });

    it('leaves a second trigger in the triggers array and merges two flushes in one turn', () => {
        const event = { ...trigger, kind: 'app_event', id: 'trg2' };
        const { flush, onSaveStep } = drawer({ ...original, triggers: [event] });
        flush(event, { label: 'New label' });
        flush(event, { disabled: true });
        expect(onSaveStep.mock.calls[1][0]).toEqual({ ...original, triggers: [{ ...event, disabled: true, label: 'New label' }] });
    });

    it('patches the original layer when moving back to a root that reuses the same step id', () => {
        const { flush, onSaveStep, render } = drawer({ ...original, layers: { check: original } }, [], 'check');
        render({ ...original, layers: { check: expanded } });
        flush(step, { label: 'In layer' });
        expect(onSaveStep.mock.calls[0][0]).toMatchObject({ layers: { check: { steps: [{ label: 'In layer' }, added] } }, steps: [step] });
    });

    it('will not send an old edit to a different layer selected on that call', () => {
        const call = { id: 'call', type: 'call_layer', layerKey: 'first' };
        const root = { ...original, steps: [step, call], layers: { first: original, second: original } };
        const { flush, onSaveStep, render } = drawer(root, ['call']);
        render({ ...root, steps: [step, { ...call, layerKey: 'second' }] });
        flush({ ...step, id: 'call/n1' }, { label: 'Should not propagate' });
        expect(onSaveStep).not.toHaveBeenCalled();
    });

    it('restores the editing scope of a folded call without leaking prefixed ids to the root', () => {
        const call = { id: 'call', type: 'call_layer', layerKey: 'check' };
        const root = { ...original, steps: [step, call], layers: { check: original } };
        const { flush, onSaveStep, render } = drawer(root, ['call']);
        render({ ...root, layers: { check: expanded } });
        flush({ ...step, id: 'call/n1' }, { label: 'Folded' });
        expect(onSaveStep.mock.calls[0][0]).toMatchObject({ layers: { check: { steps: [{ id: 'n1', label: 'Folded' }, added] } }, steps: [step, call] });
    });
});
