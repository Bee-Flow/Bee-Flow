// Cells that changed on the server behind the editor's back (the assistant's
// work): taken over as the baseline without queueing a save.

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { SheetData } from '@/api/sheetApi';
import type { SheetFormatEntry } from '@/utils/sheetFormat';

type Cells = Record<string, string>;

/** The server's cells with the edits laid over them ("" removes a cell). */
export function overlay(base: Cells | undefined, edits: Cells): Cells {
    const merged: Cells = { ...(base ?? {}) };
    for (const [name, value] of Object.entries(edits)) {
        if (value === '') delete merged[name]; else merged[name] = value;
    }
    return merged;
}

export default function useServerCells(
    idRef: MutableRefObject<string>, tabRef: MutableRefObject<string | undefined>,
    /** The cells of the tab on screen still waiting to be saved. */
    queued: () => Cells,
    setEdits: Dispatch<SetStateAction<Cells>>, setSavedAt: Dispatch<SetStateAction<Date | null>>,
    refetch: () => Promise<unknown>,
) {
    const queryClient = useQueryClient();

    const queryKey = useCallback(() => ['studio-document-sheet', idRef.current, tabRef.current ?? 'default'] as const, [idRef, tabRef]);

    /** Take cells ALREADY saved on the server. A cell edited since and still queued keeps the person's value. */
    const applySaved = useCallback((saved: Cells) => {
        const names = Object.keys(saved);
        if (!names.length) return;
        queryClient.setQueryData<SheetData>(queryKey(), (old) => (old ? { ...old, cells: overlay(old.cells, saved) } : old));
        setEdits((prev) => {
            const next = { ...prev };
            const waiting = queued();
            for (const k of names) if (!(k in waiting)) delete next[k];
            return next;
        });
        setSavedAt(new Date());
    }, [queryClient, queryKey, queued, setEdits, setSavedAt]);

    /** Read the server's cells again; only what is still queued stays laid over them. */
    const refresh = useCallback(async () => {
        await refetch();
        const waiting = queued();
        setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k in waiting)));
    }, [refetch, queued, setEdits]);

    /** Show `formats` as the tab's number formats at once (a format set from the tool row, saved apart). */
    const applyFormats = useCallback((formats: SheetFormatEntry[]) => {
        queryClient.setQueryData<SheetData>(queryKey(), (old) => (old ? { ...old, formats } : old));
    }, [queryClient, queryKey]);

    return { applySaved, refresh, applyFormats };
}
