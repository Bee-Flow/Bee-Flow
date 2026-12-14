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
    ensureAutomationCreated: (defForCreate?: FlowDefinition | null) => Promise<string | undefined>;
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

async function writePatch(o: Options, patch: Record<string, unknown>, queue: DraftQueue) {
    if (o.readOnlyRef.current) throw new Error(o.unavailable);
    const definition = patch.definition as FlowDefinition | undefined;
    const id = await o.ensureAutomationCreated(definition);
    if (!id) throw new Error(o.unavailable);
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

/** The only writer used by the inspector, settings, canvas and undo. */
export default function useVisualSave(options: Options) {
    const latest = useRef(options);
    useLayoutEffect(() => { latest.current = options; });
    const [queue] = useState(() => new DraftQueue());
    const [savingState, setSavingState] = useState<SavingState>('idle');
    const [failure, setFailure] = useState<unknown>(null);
    const [pendingTitle, setPendingTitle] = useState<string>();
    const failed = useRef<unknown>(null);
    const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
    const settled = useRef<ReturnType<typeof setTimeout> | null>(null);

    const forceSaveNow = useCallback(async () => {
        cancelTimer(debounce);
        if (!queue.dirty) return latest.current.currentRow.current;
        if (isConflict(failed.current)) throw failed.current;
        setSavingState('saving');
        try {
            await queue.flush(patch => writePatch(latest.current, patch, queue));
            if (!queue.dirty) {
                cancelTimer(debounce);
                cancelTimer(settled);
                failed.current = null;
                setPendingTitle(undefined);
                setFailure(null);
                setSavingState('saved');
                settled.current = setTimeout(() => setSavingState('idle'), 1500);
            }
            return latest.current.currentRow.current;
        } catch (e) {
            cancelTimer(debounce);
            failed.current = e;
            setFailure(e);
            setSavingState('error');
            latest.current.noteManagedRefusal(e);
            latest.current.adoptSaveRejection(e);
            throw e;
        }
    }, [queue]);

    // Keyboard, debounce and unmount have no caller to show a rejection.
    // The persistent recovery bar handles the error in these cases.
    const saveSafely = useCallback(() => { void forceSaveNow().catch(() => undefined); }, [forceSaveNow]);

    const stage = useCallback((patch: Record<string, unknown>) => {
        cancelTimer(settled);
        cancelTimer(debounce);
        queue.stage(patch);
        if (typeof patch.title === 'string') setPendingTitle(patch.title);
        if (isConflict(failed.current)) return;
        setSavingState('saving');
        debounce.current = setTimeout(saveSafely, 500);
    }, [queue, saveSafely]);

    const applyVisualDraft = useCallback((definition: FlowDefinition | null) => {
        if (!definition || latest.current.readOnlyRef.current) return;
        latest.current.setDraft(definition);
        stage({ definition });
    }, [stage]);

    const savePatch = useCallback(async (patch: Record<string, unknown>) => {
        if (latest.current.readOnlyRef.current) throw new Error(latest.current.unavailable);
        if (patch.definition) latest.current.setDraft(patch.definition as FlowDefinition);
        stage(patch);
        await forceSaveNow();
    }, [stage, forceSaveNow]);

    const discardPending = useCallback(() => {
        if (!queue.discard()) return false;
        cancelTimer(debounce);
        cancelTimer(settled);
        failed.current = null;
        setPendingTitle(undefined);
        setFailure(null);
        setSavingState('idle');
        return true;
    }, [queue]);

    useEffect(() => () => {
        cancelTimer(settled);
        if (debounce.current !== null) saveSafely();
    }, [saveSafely]);

    return { applyVisualDraft, forceSaveNow, savePatch, saveSafely, savingState, failure, pendingTitle, discardPending, queue };
}
