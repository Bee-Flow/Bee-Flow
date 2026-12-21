import { useCallback, useMemo } from 'react';
import type { MutableRefObject } from 'react';
import useFlowletAgentStream from '@/hooks/useFlowletAgentStream';
import { toast } from '../../shared/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import type useAutomationPersistence from './useAutomationPersistence';
import {
    deleteLayerFromDefinition, deleteLayerAndCalls,
    isLayerEmpty, renameLayer, countLayerRefs,
} from './flow/flowletScope';
import type useConfirm from '../../shared/useConfirm';
import type { FlowDefinition } from './flow/types';

export interface UseFlowletActionsOptions {
    effectiveDef: FlowDefinition | null;
    scopeKey: string | null;
    setScopeKey: (key: string | null) => void;
    prepareFlowlet: ReturnType<typeof useAutomationPersistence>['prepareFlowlet'];
    onVisualEditRoot: (def: FlowDefinition) => void;
    onSaveAutomation: (patch: Record<string, unknown>) => Promise<void>;
    confirm: ReturnType<typeof useConfirm>['confirm'];
    readOnlyRef: MutableRefObject<boolean>;
}

/**
 * The flowlet the canvas is drilled into: building or refining one with AI,
 * renaming it from the header's title, leaving it, and deleting it. Split out
 * of BuilderShell without a change in behaviour.
 */
export default function useFlowletActions({
    effectiveDef, scopeKey, setScopeKey, prepareFlowlet, onVisualEditRoot, onSaveAutomation, confirm, readOnlyRef,
}: UseFlowletActionsOptions) {
    // ── AI flowlet builder (separate from chat) ─────────────────────────────
    // Drives the Flowlets panel's "Build a flowlet with AI" / "Refine with AI".
    const layerAgent = useFlowletAgentStream();
    const { t } = useTranslation();
    const editLayer = useCallback(async (instruction: string, layerKey?: string) => {
        if (!instruction?.trim() || readOnlyRef.current) return false;
        const base = await prepareFlowlet().catch(() => null);
        if (!base) {
            toast.error(t('automation_edits.flowlet_save', 'Save the automation before editing a flowlet.'));
            return false;
        }
        const { automationId, expectedRevision } = base;
        const mode = layerKey ? 'refine' : 'create';
        const r = await layerAgent.send({ automationId, expectedRevision, instruction, mode, layerKey });
        if (r.error) { toast.error(r.error); return false; }
        if (!r.saved) {
            if (r.draft) toast.error(t('automation_edits.flowlet_unknown', 'Could not verify the saved flowlet. Reload the automation before editing it.'));
            return false;
        }
        if (!base.adopt(r.saved)) {
            toast.error(t('automation_edits.flowlet_changed', 'The flowlet was saved while you were editing. Your changes are still open. Review the saved version before continuing.'));
            return false;
        }
        if (!layerKey && r.layerKey) setScopeKey(r.layerKey);
        toast.success(layerKey ? t('automation_edits.flowlet_updated', 'Flowlet updated.') : t('automation_edits.flowlet_created', 'Flowlet built.'));
        return true;
    }, [prepareFlowlet, layerAgent, readOnlyRef, setScopeKey, t]);

    const onBuildLayer = useCallback((instruction: string) => editLayer(instruction), [editLayer]);
    const onRefineLayer = useCallback((key: string, instruction: string) =>
        key ? editLayer(instruction, key) : Promise.resolve(false), [editLayer]);

    const onRename = async (nextTitle: string) => {
        // While drilled into a flowlet the inline title edits the FLOWLET's
        // title — a definition edit, not an automation-row PATCH.
        if (scopeKey) {
            if (effectiveDef?.layers?.[scopeKey]) {
                onVisualEditRoot(renameLayer(effectiveDef, scopeKey, nextTitle));
            }
            return;
        }
        try { await onSaveAutomation({ title: nextTitle }); }
        catch (e: unknown) { console.warn('[BuilderShell] rename failed:', (e as Error).message); }
    };

    // Header scope descriptor + delete-flowlet action. refCount blocks the
    // delete button while any call_layer (root or sibling flowlet) still
    // references this flowlet — unless the flowlet is EMPTY, in which case
    // there is nothing to lose and the call sites go with it (BFSF-340).
    const scope = useMemo(() => {
        if (!scopeKey) return null;
        const layer = effectiveDef?.layers?.[scopeKey];
        if (!layer) return null;
        return {
            key: scopeKey,
            title: (layer.title as string | undefined) || scopeKey,
            refCount: countLayerRefs(effectiveDef, scopeKey),
            empty: isLayerEmpty(effectiveDef, scopeKey),
        };
    }, [scopeKey, effectiveDef]);

    const onExitScope = useCallback(() => setScopeKey(null), [setScopeKey]);

    const onDeleteLayer = useCallback(async () => {
        if (!scopeKey || !effectiveDef?.layers?.[scopeKey]) return;
        const refs = countLayerRefs(effectiveDef, scopeKey);
        if (refs > 0) {
            if (!isLayerEmpty(effectiveDef, scopeKey)) return;
            const label = effectiveDef.layers[scopeKey].title || scopeKey;
            const ok = await confirm({
                title: `Delete the empty flowlet “${label}”?`,
                description: `Its ${refs} “Call flowlet” ${refs === 1 ? 'step' : 'steps'} on the canvas ${refs === 1 ? 'is' : 'are'} removed too; the steps around ${refs === 1 ? 'it' : 'them'} reconnect.`,
                confirmLabel: 'Delete',
                destructive: true,
            });
            if (!ok) return;
            onVisualEditRoot(deleteLayerAndCalls(effectiveDef, scopeKey));
            setScopeKey(null);
            return;
        }
        onVisualEditRoot(deleteLayerFromDefinition(effectiveDef, scopeKey));
        setScopeKey(null);
    }, [scopeKey, effectiveDef, onVisualEditRoot, setScopeKey, confirm]);

    return { layerAgent, onBuildLayer, onRefineLayer, onRename, scope, onExitScope, onDeleteLayer };
}
