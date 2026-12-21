import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { AutomationRow } from './useBuilderHydration';
import type { FlowDefinition } from './flow/types';
import type { unwrapRow as unwrapRowFn, RowAnswer } from './unwrapRow';
import type { SavingState } from './header/LiveActions';
import DraftQueue from './draftQueue';

interface Options {
    updateOne: (id: string, body: unknown) => Promise<unknown>;
    unwrapRow: typeof unwrapRowFn;
    ensureAutomationCreated: (defForCreate?: FlowDefinition | null, requestedTitle?: string) => Promise<string | undefined>;
    currentRow: MutableRefObject<AutomationRow | null | undefined>;
    adoptRow: (a: AutomationRow) => void;
    setDraft: (def: FlowDefinition) => void;
    markServerConfirmed: (def: FlowDefinition) => void;
    adoptSaveValidation: (r: unknown) => void;
    adoptSaveRejection: (e: unknown) => void;
    noteManagedRefusal: (e: unknown) => boolean;
    readOnlyRef: MutableRefObject<boolean>;
    isStep: boolean;
    unavailable: string;
}

type Timer = MutableRefObject<ReturnType<typeof setTimeout> | null>;
function cancelTimer(timer: Timer) {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
}

function isConflict(error: unknown) {
    return (error as { code?: string } | null)?.code === 'automation_changed';
}

async function targetForUpdate(o: Options, patch: Record<string, unknown>) {
    const definition = patch.definition as FlowDefinition | undefined;
    const title = typeof patch.title === 'string' ? patch.title : undefined;
    const creatingByName = !o.currentRow.current?.id && !!title && Object.keys(patch).length === 1;
    const id = await o.ensureAutomationCreated(definition, title);
    if (!id) throw new Error(o.unavailable);
    // The title was already accepted by POST. A concurrent create could have
    // used a different title, in which case the regular update is still due.
    return creatingByName && o.currentRow.current?.title === title ? null : id;
}

async function writePatch(o: Options, patch: Record<string, unknown>, queue: DraftQueue) {
    if (o.readOnlyRef.current) throw new Error(o.unavailable);
    const id = await targetForUpdate(o, patch);
    if (!id) return;
    const definition = patch.definition as FlowDefinition | undefined;
    const expectedRevision = !o.isStep && o.currentRow.current?.draftRevision;
    const result = await o.updateOne(id, expectedRevision ? { ...patch, expectedRevision } : patch);
    const row = o.unwrapRow(result as RowAnswer);
    if (!row?.id || row.id !== id) throw new Error(o.unavailable);
    o.adoptRow(row);
    const saved = row.definition ?? definition;
    if (saved) o.markServerConfirmed(saved);
    // A delayed response must not replace a more recent edit in the canvas.
    if (definition && !queue.pending?.definition) {
        if (saved) o.setDraft(saved);
        o.adoptSaveValidation(result);
    }
}

function useSaveFeedback(latestRef: MutableRefObject<Options>) {
    const [savingState, setSavingState] = useState<SavingState>('idle');
    const [failure, setFailure] = useState<unknown>(null);
    const [pendingTitle, setPendingTitle] = useState<string>();
    const failedRef = useRef<unknown>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const settledRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearFeedback = useCallback(() => {
        cancelTimer(settledRef);
        failedRef.current = null;
        setPendingTitle(undefined);
        setFailure(null);
    }, []);

    const showFailure = useCallback((error: unknown) => {
        cancelTimer(debounceRef);
        cancelTimer(settledRef);
        failedRef.current = error;
        setFailure(error);
        setSavingState('error');
    }, []);

    // A publish or test can discover that another tab changed a clean
    // draft. Preserve any edits made while its request was in flight.
    const noteActionRefusal = useCallback((error: unknown) => {
        if (!isConflict(error)) return latestRef.current.noteManagedRefusal(error);
        showFailure(error);
        return true;
    }, [showFailure, latestRef]);

    return { savingState, setSavingState, failure, failedRef, pendingTitle, setPendingTitle, debounceRef, settledRef,
        showFailure, clearFeedback, noteActionRefusal };
}

/** The only writer used by the inspector, settings, canvas and undo. */
export default function useVisualSave(options: Options) {
    const latestRef = useRef(options);
    useLayoutEffect(() => { latestRef.current = options; });
    const [queue] = useState(() => new DraftQueue());
    const { savingState, setSavingState, failure, failedRef, pendingTitle, setPendingTitle, debounceRef, settledRef,
        showFailure, clearFeedback, noteActionRefusal } = useSaveFeedback(latestRef);

    const forceSaveNow = useCallback(async () => {
        cancelTimer(debounceRef);
        if (isConflict(failedRef.current)) throw failedRef.current;
        if (!queue.dirty) return latestRef.current.currentRow.current;
        setSavingState('saving');
        try {
            await queue.flush(patch => writePatch(latestRef.current, patch, queue));
            if (!queue.dirty) {
                cancelTimer(debounceRef);
                clearFeedback();
                setSavingState('saved');
                settledRef.current = setTimeout(() => setSavingState('idle'), 1500);
            }
            return latestRef.current.currentRow.current;
        } catch (e) {
            showFailure(e);
            latestRef.current.noteManagedRefusal(e);
            latestRef.current.adoptSaveRejection(e);
            throw e;
        }
    }, [queue, showFailure, clearFeedback, debounceRef, settledRef, failedRef, setSavingState]);

    // Keyboard, debounce and unmount have no caller to show a rejection.
    // The persistent recovery bar handles the error in these cases.
    const saveSafely = useCallback(() => { void forceSaveNow().catch(() => undefined); }, [forceSaveNow]);

    const stage = useCallback((patch: Record<string, unknown>) => {
        cancelTimer(settledRef);
        cancelTimer(debounceRef);
        queue.stage(patch);
        if (typeof patch.title === 'string') setPendingTitle(patch.title);
        if (isConflict(failedRef.current)) return;
        setSavingState('saving');
        debounceRef.current = setTimeout(saveSafely, 500);
    }, [queue, saveSafely, debounceRef, settledRef, failedRef, setSavingState, setPendingTitle]);

    const applyVisualDraft = useCallback((definition: FlowDefinition | null) => {
        if (!definition || latestRef.current.readOnlyRef.current) return;
        latestRef.current.setDraft(definition);
        stage({ definition });
    }, [stage]);

    const savePatch = useCallback(async (patch: Record<string, unknown>) => {
        if (latestRef.current.readOnlyRef.current) throw new Error(latestRef.current.unavailable);
        if (patch.definition) latestRef.current.setDraft(patch.definition as FlowDefinition);
        stage(patch);
        await forceSaveNow();
    }, [stage, forceSaveNow]);

    const discardPending = useCallback(() => {
        if (!queue.discard()) return false;
        cancelTimer(debounceRef);
        clearFeedback();
        setSavingState('idle');
        return true;
    }, [queue, clearFeedback, debounceRef, setSavingState]);

    useEffect(() => () => {
        cancelTimer(settledRef);
        if (debounceRef.current !== null) saveSafely();
    }, [saveSafely, debounceRef, settledRef]);

    return { noteActionRefusal, applyVisualDraft, forceSaveNow, savePatch, saveSafely, savingState, failure, pendingTitle, discardPending, queue };
}
