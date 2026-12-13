import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newStep, type ActionStep } from '../stepKinds';
import { graphToSteps, makeId, parseId, stepsToGraph, stripStepIds, withStepIds, type FlowStep, type GraphNode, type StepNode } from '../stepGraph';
import useStepReferences from '../useStepReferences';
import useTranslation from '@/hooks/useTranslation';
import type { BandItem } from '@/components/automation/Builder/flow/rowBands';
import type { FlowBodyProps } from '../ActionFlowEditor.types';
import { indexAfter, dropScopeEdges, canMove, normalizeToSequence, duplicateInGraph, withNewStep } from './ActionFlowEditor.helpers';
import { PickOrAddStep, SelectedStepPanel, StepContextMenu, StepPalette } from './FlowStepPanels';

import ActionOutline from './ActionOutline';

/** The run options of a sequence action, as written (none for any other kind). */
function sequenceRunOptions(action: unknown): Record<string, unknown> {
    if (!action || typeof action !== 'object' || (action as { kind?: unknown }).kind !== 'sequence') return {};
    const out: Record<string, unknown> = {};
    for (const key of ['background', 'lockKey', 'progressVar', 'runOn']) {
        const v = (action as Record<string, unknown>)[key];
        if (v !== undefined) out[key] = v;
    }
    return out;
}

export function FlowBody({ action, onChange, definition, node = null, disabled = false, formFields = [], actionId = null }: FlowBodyProps) {
    const { t } = useTranslation();
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [adding, setAdding] = useState<{ prefix: string; after?: string } | null>(null);   // { prefix, after? } — where
    const [ctxMenu, setCtxMenu] = useState<BandItem | null>(null); // { id, x, y } — right-click

    // Ids are editor-only: assigned on the way in, stripped on the way out.
    const withIds = useMemo(() => withStepIds(normalizeToSequence(action)), [action]);
    const graph = useMemo(() => stepsToGraph(withIds, t), [withIds, t]);

    const screens = useMemo(() => definition?.screens || [], [definition?.screens]);
    const references = useStepReferences(definition, actionId);
    const selected = graph.nodes.find((n): n is StepNode => n.id === selectedId && !n.isEntry) || null;

    /**
     * The scope a step was just appended to, held until the new graph arrives.
     *
     * A step's id is DERIVED from its position on every render (withStepIds
     * numbers the tree in pre-order) and stripped again on the way out, so the
     * temporary id addStep hands to graphToSteps does not survive the round
     * trip. Selecting that id therefore selected nothing: you picked "Show a
     * message" from the palette and the settings panel stayed on "Pick a step
     * to change it", with the new step's required Message field never shown.
     *
     * So the position is what is held, and resolved to an id once the rebuilt
     * graph is in hand.
     */
    const pendingScopeRef = useRef<{ prefix: string; at: number; } | null>(null);
    const tempIdRef = useRef(0);
    useEffect(() => {
        const pending = pendingScopeRef.current;
        if (!pending) return;
        pendingScopeRef.current = null;
        const scoped = graph.nodes.filter((n) => n.prefix === pending.prefix && !n.isEntry);
        const added = scoped[pending.at] || scoped[scoped.length - 1];
        if (added) setSelectedId(added.id);
    }, [graph]);

    // The sequence's run options (background / lockKey / progressVar / runOn) ride along: an
    // edit changes the steps, never how the action runs.
    const commitSteps = useCallback((steps: FlowStep[]) => {
        onChange({ ...sequenceRunOptions(action), kind: 'sequence', steps: stripStepIds(steps) });
    }, [onChange, action]);

    /** Replace one step, wherever it sits. */
    const patchStep = useCallback((id: string, patch: ActionStep) => {
        const nodes = graph.nodes.map((n) => (n.id === id ? { ...n, step: { ...n.step, ...patch } } as GraphNode : n));
        commitSteps(graphToSteps(nodes, graph.edges));
    }, [graph, commitSteps]);

    const removeStep = useCallback((id: string) => {
        const gone = new Set([id, ...graph.nodes.filter((n) => n.id.startsWith(`${id}/`)).map((n) => n.id)]);
        const nodes = graph.nodes.filter((n) => !gone.has(n.id));
        const edges = graph.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
        setSelectedId(null);
        commitSteps(graphToSteps(nodes, edges));
    }, [graph, commitSteps]);

    const addStep = useCallback((kind: string, prefix: string, at: number | null = null) => {
        // Editor-only and thrown away by the commit below; a counter rather than
        // a clock so two adds in the same millisecond cannot share an id.
        tempIdRef.current += 1;
        const step = { ...newStep(kind, { screenId: screens[0]?.id || '', t }), id: `n${tempIdRef.current}` };
        const added = withNewStep(graph, kind, step, prefix, at);
        setAdding(null);
        pendingScopeRef.current = { prefix, at: added.at };
        commitSteps(graphToSteps(added.nodes, added.edges));
    }, [graph, screens, commitSteps, t]);

    /**
     * A copy of one step, right after the original — and everything inside it.
     *
     * graphToSteps rebuilds a container's children from the GRAPH, not from the
     * step object, so copying the step alone would produce a duplicate with
     * every branch emptied. The whole subtree is re-prefixed under the copy's
     * id and its edges come along, which is what keeps the branches populated
     * and in order.
     */
    const duplicateStep = useCallback((id: string) => {
        const { prefix } = parseId(id);
        const at = graph.nodes.filter((n) => n.prefix === prefix && !n.isEntry).findIndex((n) => n.id === id);
        if (at === -1) return;

        tempIdRef.current += 1;
        const copy = duplicateInGraph(graph, id, makeId(prefix, `n${tempIdRef.current}`));
        pendingScopeRef.current = { prefix, at: at + 1 };
        commitSteps(graphToSteps(copy.nodes, copy.edges));
    }, [graph, commitSteps]);

    /** Reorder just this scope. Without its old edges graphToSteps follows the new array order. */
    const moveStep = useCallback((id: string, delta: number) => {
        const { prefix } = parseId(id);
        const scoped = graph.nodes.filter((n) => n.prefix === prefix && !n.isEntry);
        const at = scoped.findIndex((n) => n.id === id);
        const to = at + delta;
        if (at === -1 || to < 0 || to >= scoped.length) return;

        const reordered = scoped.slice();
        [reordered[at], reordered[to]] = [reordered[to], reordered[at]];

        // Rebuild the node list with this scope's nodes in their new order,
        // leaving every other scope exactly where it was.
        let next = 0;
        const nodes = graph.nodes.map((n) => (
            (n.prefix === prefix && !n.isEntry) ? reordered[next++] : n
        ));
        pendingScopeRef.current = { prefix, at: to };
        commitSteps(graphToSteps(nodes, dropScopeEdges(graph.edges, prefix)));
    }, [graph, commitSteps]);

    return (
        <div className="studio-action-editor" data-action-flow>
            <div className="studio-action-split">
                <ActionOutline nodes={graph.nodes} selected={selectedId} options={references.options}
                    select={(id) => { setSelectedId(id); setAdding(null); }}
                    add={disabled ? undefined : setAdding} menu={disabled ? undefined : setCtxMenu} />
                <aside aria-label={t('studio_logic.properties', 'Settings')}>
                    {adding ? (
                        <StepPalette
                            onPick={(kind) => addStep(kind, adding.prefix, indexAfter(graph, adding.after))}
                            onCancel={() => setAdding(null)}
                        />
                    ) : selected ? (
                        <SelectedStepPanel
                            t={t} selected={selected} disabled={disabled} canMoveEarlier={canMove(graph, selected.id, -1)} canMoveLater={canMove(graph, selected.id, 1)}
                            onMove={(delta) => moveStep(selected.id, delta)} onRemove={() => removeStep(selected.id)} onPatch={(next) => patchStep(selected.id, next)}
                            definition={definition} node={node} screens={screens} formFields={formFields} actionId={actionId}
                        />
                    ) : (
                        <PickOrAddStep t={t} disabled={disabled} onAdd={() => setAdding({ prefix: '' })} />
                    )}
                </aside>

            </div>
            {ctxMenu ? <StepContextMenu menu={ctxMenu} disabled={disabled} onDuplicate={duplicateStep} onDelete={removeStep} onClose={() => setCtxMenu(null)} /> : null}
        </div>
    );
}
