/**
 * The data model as the server last accepted it, and what the panel says about a save: the
 * snapshot (and its tables in the draft's own shape) that "unsaved" compares with, the table a
 * reload stays on, and the sentence after a save (rows updated, values kept, live at once).
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';

import type { DataModel, ModelTable } from './tablesManagerModel';

/** What the sentence after a save reads of the server's answer. */
export interface SavedAnswer {
    report?: { recomputed?: Array<{ rows?: number | null }>; converted?: Array<{ rows?: number | null }> } | null;
    restorePoints?: unknown[];
    /** A builder's save object by object: how many objects wait for the owner, and how many were stored. */
    heldParts?: number;
    savedParts?: number;
}

/**
 * "Data model saved", plus how many rows a recompute or conversion touched. The live version of an
 * app reads the same data model, so for a live app the save is live at once, and it says so. A
 * builder's save that waits for the owner as a whole says nothing here (null: the panel already said
 * what waits); one that stored part of it says only that part is saved (and live), the rest waits.
 */
export function savedMessage(res: SavedAnswer, t: TranslateFn, live = false): string | null {
    if (res.heldParts) {
        if (!res.savedParts) return null;
        return live
            ? t('studio_builders.saved_part_live', 'The other changes are saved and live at once; the rest waits for the owner.')
            : t('studio_builders.saved_part', 'The other changes are saved; the rest waits for the owner.');
    }
    const rows = [...(res.report?.recomputed || []), ...(res.report?.converted || [])].reduce((n, e) => n + (e.rows || 0), 0);
    const saved = rows > 0
        ? t('studio_apps_tables.migration.saved_rows', 'Data model saved — {n} row values updated.', { n: rows })
        : t('studio_apps_tables.manager.saved', 'Data model saved.');
    const kept = res.restorePoints?.length ? ` ${t('studio_tests.dm_saved_kept', 'What the save took away is kept in a restore point: the table panel can put it back.')}` : '';
    return live ? `${saved}${kept} ${t('studio_tests.dm_saved_live', 'The app is live, so the change is live at once.')}` : `${saved}${kept}`;
}

/** Whether the draft's fields of a saved table differ from those the server last accepted (the rows still show the saved ones). */
export function fieldsUnsavedOf(table: ModelTable | null, savedTables: ModelTable[]): boolean {
    const saved = table ? savedTables.find((tb) => tb.id === table.id) : undefined;
    return !!table && !!saved && JSON.stringify(table.fields || []) !== JSON.stringify(saved.fields || []);
}

/** The table to show after a load: the one shown before when it is still there, else the first. */
export function keptSelection(current: string | null, tables: Array<{ id: string }> | undefined): string | null {
    const list = tables || [];
    return current && list.some((tb) => tb.id === current) ? current : list[0]?.id || null;
}

/**
 * The model exactly as the server last accepted it. Comparing against this snapshot (rather than
 * clearing a flag when a save returns) keeps edits made WHILE that save was in flight marked as
 * unsaved. `savedModelTables`: its tables, in the draft's own shape (what "unsaved" compares with).
 * `liveRef`: the app is live (set by the panel from the go-live view), so a save is live at once.
 */
export function useSavedSnapshot() {
    const [savedSnapshot, setSavedSnapshot] = useState('');
    const savedModelTables = useMemo<ModelTable[]>(() => {
        try { return savedSnapshot ? ((JSON.parse(savedSnapshot) as DataModel).tables || []) : []; } catch { return []; }
    }, [savedSnapshot]);
    const liveRef = useRef(false);
    const setLive = useCallback((live: boolean) => { liveRef.current = live; }, []);
    return { savedSnapshot, setSavedSnapshot, savedModelTables, liveRef, setLive };
}

