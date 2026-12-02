// Undo/redo history for manual edits. Each frame captures the before/after of
// one setCells call. undo()/redo() apply the opposite direction through the
// same commit path, so the save queue still sends the restored value.
// The history belongs to the tab on screen: reset() empties it when the tab
// changes, so Ctrl+Z never writes one tab's old values into another.

import { useCallback, useRef, useState } from 'react';

interface CellChange { before: string; after: string; }
interface HistoryFrame { changes: Record<string, CellChange>; }

export interface SheetHistory {
    /** Whether a history-driven apply is currently running. */
    readonly isApplying: boolean;
    /** Record a setCells call so it can later be undone. */
    push: (changes: Record<string, string>, previousCells: Record<string, string>) => void;
    /** Apply the previous frame in the opposite direction. Returns true if there was a frame. */
    undo: () => boolean;
    redo: () => boolean;
    /** Forget every frame (another tab is shown). */
    reset: () => void;
    /** Whether there is something to undo / redo, for the buttons. */
    readonly canUndo: boolean;
    readonly canRedo: boolean;
}

const MAX_HISTORY = 100;

export default function useSheetHistory(
    apply: (changes: Record<string, string>) => void,
    readOnlyRef: { current: boolean },
): SheetHistory {
    const stack = useRef<HistoryFrame[]>([]);
    const pointer = useRef(-1);
    const applying = useRef(false);

    const [can, setCan] = useState({ undo: false, redo: false });
    const tell = useCallback(() => {
        const next = { undo: pointer.current >= 0, redo: pointer.current < stack.current.length - 1 };
        setCan((was) => (was.undo === next.undo && was.redo === next.redo ? was : next));
    }, []);

    const push = useCallback((changes: Record<string, string>, previousCells: Record<string, string>) => {
        const frame: HistoryFrame = { changes: {} };
        for (const [name, after] of Object.entries(changes)) {
            const before = previousCells[name] ?? '';
            if (before === after) continue;
            frame.changes[name] = { before, after };
        }
        if (!Object.keys(frame.changes).length) return;
        // Drop any redo frames that exist after the current point.
        stack.current = stack.current.slice(0, pointer.current + 1);
        stack.current.push(frame);
        if (stack.current.length > MAX_HISTORY) stack.current.shift();
        pointer.current = stack.current.length - 1;
        tell();
    }, [tell]);

    const popFrame = useCallback((direction: 'before' | 'after') => {
        const frame = direction === 'before' ? stack.current[pointer.current] : stack.current[pointer.current + 1];
        if (!frame) return false;
        const changes: Record<string, string> = {};
        for (const [name, cell] of Object.entries(frame.changes)) changes[name] = direction === 'before' ? cell.before : cell.after;
        applying.current = true;
        if (!readOnlyRef.current) apply(changes);
        applying.current = false;
        pointer.current += direction === 'before' ? -1 : 1;
        tell();
        return true;
    }, [apply, readOnlyRef, tell]);

    const undo = useCallback(() => popFrame('before'), [popFrame]);
    const redo = useCallback(() => popFrame('after'), [popFrame]);

    const reset = useCallback(() => { stack.current = []; pointer.current = -1; tell(); }, [tell]);

    return {
        get isApplying() { return applying.current; },
        push,
        undo,
        redo,
        reset,
        canUndo: can.undo,
        canRedo: can.redo,
    };
}
