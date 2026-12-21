import { useCallback, useEffect, useRef, useLayoutEffect } from 'react';
import { deepEqual } from '@/utils/deepEqual';
import { emptyAutomationDefinition } from '@/api/queries/automation/emptyDefinition';
import type { MutableRefObject } from 'react';
import { setScopedGraph } from './flow/flowletScope';
import { normalizeDefinitionShape } from './flow/normalizeDefinition';
import useAutomationDraftHistory from './flow/useAutomationDraftHistory';
import useVisualSave from './useVisualSave';
import type { unwrapRow } from './unwrapRow';
import type useAutomationApi from '@/hooks/useAutomationApi';
import type useAutomationBuilderStream from '@/hooks/useAutomationBuilderStream';
import type useBuilderHydration from './useBuilderHydration';
import type { SavedFlowlet } from '@/hooks/useFlowletAgentStream';
import type { AutomationRow } from './useBuilderHydration';
import type { RowAnswer } from './unwrapRow';
import type { FlowDefinition } from './flow/types';


// A fresh Step's root graph: a single layer_input trigger (its input contract)
// + a single layer_output step (its return). Same shape as an inline Flowlet,
// but at the document root. Seeded so the canvas is usable immediately.
export function makeBlockSkeleton() {
    return {
        schemaVersion: 2,
        trigger: { id: 'trg', type: 'trigger', kind: 'layer_input', params: [] },
        steps: [{ id: 'out', type: 'layer_output', fields: {} }],
        edges: [],
    };
}

function firstTitle(title: string | null | undefined, requested: string | undefined, isStep: boolean) {
    return requested || title || (isStep ? 'Untitled Step' : 'Untitled automation');
}

export interface UseAutomationPersistenceOptions {
    api: ReturnType<typeof useAutomationApi>;
    isStep: boolean;
    apiCreateOne: (body: unknown) => Promise<unknown>;
    apiUpdateOne: (id: string, body: unknown) => Promise<unknown>;
    unwrapRow: typeof unwrapRow;
    state: ReturnType<typeof useAutomationBuilderStream>['state'];
    serverAutomation: ReturnType<typeof useBuilderHydration>['serverAutomation'];
    setServerAutomation: ReturnType<typeof useBuilderHydration>['setServerAutomation'];
    hydrate: ReturnType<typeof useAutomationBuilderStream>['hydrate'];
    setDraft: (nextDef: unknown) => void;
    markServerConfirmed: (nextDef: unknown) => void;
    setValidation: ReturnType<typeof useAutomationBuilderStream>['setValidation'];
    noteManagedRefusal: (e: unknown) => boolean;
    readOnlyRef: MutableRefObject<boolean>;
    effectiveDef: FlowDefinition | null;
    scopeKey: string | null;
    setScopeKey: (key: string | null) => void;
    t: (key: string, fallback?: string, vars?: Record<string, unknown>) => string;
}

/**
 * Everything that writes the builder's definition or row to the server: the
 * lazy create, the inspector's awaited save, the canvas's debounced save
 * (useVisualSave), the undo/redo history it feeds, the row-level PATCH behind
 * rename and Settings, and the unsaved-changes guard. Split out of
 * BuilderShell without a change in behaviour.
 */
export default function useAutomationPersistence({
    isStep, apiCreateOne, apiUpdateOne, unwrapRow, state, serverAutomation, setServerAutomation,
    hydrate, setDraft, markServerConfirmed, setValidation, noteManagedRefusal, readOnlyRef,
    effectiveDef, scopeKey, setScopeKey, t,
}: UseAutomationPersistenceOptions) {
    const currentRow = useRef(serverAutomation);
    const adoptRow = useCallback((row: AutomationRow) => {
        currentRow.current = row;
        setServerAutomation(row);
    }, [setServerAutomation]);

    /**
     * Adopt a definition the server has just persisted for a WHOLE-DOCUMENT
     * write: point the local draft at it AND move the "last confirmed by the
     * server" baseline to it.
     *
     * The two always belong together, and getting it half right is silent data
     * loss rather than an error: `markServerConfirmed` alone leaves `state.draft`
     * on the pre-write definition, and the next canvas edit is committed on top
     * of that stale draft — so the write that just succeeded is PUT away again
     * (this is exactly how a saved Settings tab lost its notificationSettings
     * the moment the user added a step). One helper so a future fourth call
     * site can't repeat it.
     *
     * NOT used by the debounced visual-save path: there the local draft is
     * already the newest thing there is (applyVisualDraft set it before the PUT
     * was even scheduled), and re-adopting the server's echo would revert edits
     * made while the request was in flight. That path confirms only.
     */
    const adoptPersistedDefinition = useCallback((def: FlowDefinition | null | undefined) => {
        if (!def) return;
        setDraft(def);
        markServerConfirmed(def);
    }, [setDraft, markServerConfirmed]);

    /**
     * The validation chip and the node badges read `state.validation`, which
     * only the AI builder's `validation_errors` event used to write. Every
     * save of a definition gets the server's own verdict back, so adopt it
     * (BFSF-58): the warnings of a successful PUT, or the blocking records of
     * a 400. Otherwise a manual edit left the builder's last pass on screen
     * (fixed problems stayed, new ones never showed) and an automation built by
     * hand never showed any. A response without `warnings` (the Steps route
     * sends none) changes nothing. The automation route answers `warnings: []`
     * even to a PUT that carried no definition, so only call this for a save
     * that sent one (onSaveAutomation checks `patch.definition`).
     */
    const adoptSaveValidation = useCallback((r: unknown) => {
        if (Array.isArray((r as { warnings?: unknown[] } | null | undefined)?.warnings)) setValidation({ errors: [], warnings: (r as { warnings: unknown[] }).warnings });
    }, [setValidation]);
    const adoptSaveRejection = useCallback((e: unknown) => {
        if ((e as { status?: number } | null | undefined)?.status === 400 && Array.isArray((e as { details?: unknown[] }).details)) setValidation({ errors: (e as { details: unknown[] }).details, warnings: [] });
    }, [setValidation]);

    /**
     * @param {object} nextGraph      the edited SCOPED graph
     * @param {object|null} layerPatches  flowlets edited in the same pass, when
     *        the inspector was showing a step inside an expanded flowlet
     *        (see BuildTab's onSaveStepFlat / flow/inlineFlowlets.js)
     */
    const onSaveStep = async (nextGraph: FlowDefinition, layerPatches: Record<string, FlowDefinition> | null = null, targetScope = scopeKey) => {
        // A definition write: refused here, before the draft or the server see it.
        if (readOnlyRef.current) throw Object.assign(new Error(t('managed_part.save_refused', 'This part is managed by a Solution stage. Change it in Dev and deploy.')), { status: 409, code: 'managed_part' });
        // The inspector edits the SCOPED graph — wrap it back into the
        // whole document before persisting so the server always receives
        // a complete definition.
        let whole = setScopedGraph(effectiveDef, targetScope, nextGraph);
        if (layerPatches && Object.keys(layerPatches).length) {
            whole = { ...whole, layers: { ...(whole.layers || {}), ...layerPatches } };
        }
        const nextDef = normalizeDefinitionShape(whole);
        // Record the inspector's edit as an undo/redo entry. It used to write
        // the draft straight through, so the edit never entered the history
        // stack — a Redo afterwards popped a `future` snapshot captured BEFORE
        // it and silently reverted the inspector's work.
        //
        draftHistory.commit(nextDef);
        // Replace any earlier debounced graph and wait for this inspector
        // change, even if a previous PUT is still returning.
        await savePatch({ definition: nextDef });
    };

    /**
     * Lazy-create the automation when the user starts building via the
     * visual editor (palette / drag) before sending a chat message.
     * Returns the resolved aid. Re-entrant safe: concurrent callers
     * share the same in-flight create promise so the user can't end up
     * with two stub automations from a flurry of clicks.
     */
    const createInflightRef = useRef<Promise<string | undefined> | null>(null);
    const ensureAutomationCreated = useCallback(async (defForCreate?: FlowDefinition | null, requestedTitle?: string) => {
        const existing = state.automationId || currentRow.current?.id || serverAutomation?.id;
        if (existing) return existing;
        if (createInflightRef.current) return createInflightRef.current;
        const body = {
            // The builder recognises this sentinel and proposes a name on first use.
            // Translate it at display time, just as we do generated trigger labels.
            title: firstTitle(serverAutomation?.title, requestedTitle, isStep),
            definition: normalizeDefinitionShape(
                defForCreate || state.draft || serverAutomation?.definition || (isStep ? makeBlockSkeleton() : emptyAutomationDefinition()),
            ),
        };
        createInflightRef.current = (async () => {
            try {
                const r = await apiCreateOne(body);
                const created = unwrapRow(r as RowAnswer);
                if (!created?.id) throw new Error(t('automation_canvas.create_failed', 'The draft could not be created.'));
                adoptRow(created);
                hydrate({ automationId: created.id });
                return created.id;
            } finally {
                createInflightRef.current = null;
            }
        })();
        return createInflightRef.current;
    }, [isStep, state.automationId, state.draft, serverAutomation, hydrate, apiCreateOne, adoptRow, unwrapRow, t]);

    const { noteActionRefusal, applyVisualDraft, forceSaveNow: flushWrites, savePatch, savingState, failure, pendingTitle, discardPending, queue } = useVisualSave({
        updateOne: apiUpdateOne, unwrapRow, ensureAutomationCreated, currentRow, adoptRow, setDraft, markServerConfirmed,
        adoptSaveValidation, adoptSaveRejection, noteManagedRefusal, readOnlyRef, isStep,
        unavailable: t('automation_canvas.save_unavailable', 'Unable to save this draft. Check your access and try again.'),
    });

    // Only external actions include the form. Its own write uses the base
    // queue directly, avoiding a flush waiting for itself.
    const forceSaveNow = useCallback(() => queue.beforeAction(flushWrites), [queue, flushWrites]);
    const saveSafely = useCallback(() => { void forceSaveNow().catch(() => undefined); }, [forceSaveNow]);

    useLayoutEffect(() => {
        if (!serverAutomation?.id || queue.hasChanges) return;
        const old = currentRow.current;
        // A refresh after a run may be newer than the graph the user sees.
        // Never take a revision alone: that would silently overwrite a
        // concurrent change on the next edit. A saved AI turn may update both.
        if (old?.id !== serverAutomation.id || !old.draftRevision ||
            (serverAutomation.draftRevision && deepEqual(serverAutomation.definition, effectiveDef))) {
            currentRow.current = serverAutomation;
        }
    }, [serverAutomation, queue, effectiveDef]);

    useEffect(() => {
        const handler = (e: BeforeUnloadEvent) => {
            const baseline = state.lastServerDraft || serverAutomation?.definition || null;
            if (!queue.hasChanges && !state.running && (state.draft == null || deepEqual(state.draft, baseline))) return;
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [state.running, state.draft, state.lastServerDraft, serverAutomation, queue]);

    const draftHistory = useAutomationDraftHistory({
        currentDraft: effectiveDef,
        apply: applyVisualDraft,
    });

    /**
     * Whole-document commit (history entry + debounced persist). Used by
     * scope-spanning edits (create flowlet + insert call_layer, delete flowlet,
     * rename flowlet) that already operate on the full definition.
     */
    const onVisualEditRoot = useCallback((nextDef: FlowDefinition) => {
        draftHistory.commit(nextDef);
    }, [draftHistory]);

    /**
     * Canvas write path. The diagram/palette hand us the graph for the
     * CURRENT scope — wrap it back into the whole document before the
     * history commit so one undo entry covers the edit and persistence
     * always sees complete definitions.
     */
    const onVisualEdit = useCallback((nextGraph: FlowDefinition) => {
        draftHistory.commit(setScopedGraph(effectiveDef, scopeKey, nextGraph));
    }, [draftHistory, effectiveDef, scopeKey]);

    /**
     * Sync local state after an out-of-band whole-document replacement
     * (raw JSON save, version restore). Without setDraft the stale SSE
     * draft keeps overriding the saved definition on the canvas, and
     * undoing across a wholesale replacement is incoherent — so the
     * history resets too.
     */
    const syncServerRow = useCallback((a: AutomationRow | null | undefined) => {
        if (!a) return;
        if (!discardPending()) return;
        adoptRow(a);
        adoptPersistedDefinition(a.definition);
        draftHistory.reset();
        // A wholesale replacement may have removed the flowlet we were
        // looking at — exit to root rather than risk a dead scope.
        setScopeKey(null);
    }, [adoptPersistedDefinition, draftHistory, setScopeKey, adoptRow, discardPending]);

    const { checkpoint } = draftHistory;
    /** Capture the exact row the flowlet agent will edit. A local change made
     * during generation must survive even if the server response arrives late. */
    const prepareFlowlet = useCallback(async () => {
        await forceSaveNow();
        await ensureAutomationCreated();
        const base = currentRow.current;
        if (!base?.id || !base.definition || !base.draftRevision) return null;
        const adopt = (saved: SavedFlowlet) => {
            const latest = currentRow.current;
            if (queue.hasChanges || !latest || latest.id !== saved.id || latest.draftRevision !== base.draftRevision) return false;
            checkpoint(base.definition ?? null, saved.definition);
            adoptRow({ ...latest, ...saved });
            adoptPersistedDefinition(saved.definition);
            return true;
        };
        return { automationId: base.id, expectedRevision: base.draftRevision, adopt };
    }, [forceSaveNow, ensureAutomationCreated, queue, checkpoint, adoptRow, adoptPersistedDefinition]);

    /**
     * Save automation-level fields (title / description / definition).
     * Used by:
     *   - inline rename in BuilderHeader (`onRename` → `onSaveAutomation({title})`)
     *   - SettingsTab apply
     * Drives the saving pill state machine.
     */
    const onSaveAutomation = useCallback(async (patch: Record<string, unknown>) => {
        // Settings persist immediately. Include each change in history without
        // scheduling another canvas save or leaving a stale Redo available.
        if (patch.definition && !readOnlyRef.current) checkpoint(effectiveDef, patch.definition as FlowDefinition);
        await savePatch(patch);
    }, [checkpoint, effectiveDef, savePatch, readOnlyRef]);
    return {
        savingState, ensureAutomationCreated, onSaveStep, draftHistory, onVisualEditRoot,
        onVisualEdit, syncServerRow, forceSaveNow, onSaveAutomation, prepareFlowlet,
        saveSafely, failure, pendingTitle, queue, noteActionRefusal,
    };
}
