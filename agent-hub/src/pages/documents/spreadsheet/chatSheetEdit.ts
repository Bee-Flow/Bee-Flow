// What the chat changed in a spreadsheet, as the document_update event carries it: the tab and every
// cell it wrote, before and after. The open sheet takes it as one undo step and lights the cells up a
// moment (useCellFlash), so a change made from the chat is as visible, and as reversible, as a typed one.

import { useCallback, useEffect, useRef, useState } from 'react';

export interface ChatSheetEdit {
    tab: string;
    changes: Record<string, { before: string; after: string }>;
}

const FLASH_MS = 3000;

function isChange(v: unknown): v is { before: string; after: string } {
    return !!v && typeof v === 'object' && typeof (v as { before?: unknown }).before === 'string' && typeof (v as { after?: unknown }).after === 'string';
}

/** The sheet edit of an event's detail, or null when there is none (or it is not one). */
export function chatSheetEditOf(sheet: unknown): ChatSheetEdit | null {
    if (!sheet || typeof sheet !== 'object') return null;
    const { tab, changes } = sheet as { tab?: unknown; changes?: unknown };
    if (typeof tab !== 'string' || !changes || typeof changes !== 'object') return null;
    const entries = Object.entries(changes as Record<string, unknown>);
    if (!entries.length || !entries.every(([, c]) => isChange(c))) return null;
    return { tab, changes: changes as ChatSheetEdit['changes'] };
}

/** The values on one side of an edit: `{ A2: 'Gerard' }`. */
export function sideOf(edit: ChatSheetEdit, side: 'before' | 'after'): Record<string, string> {
    return Object.fromEntries(Object.entries(edit.changes).map(([name, c]) => [name, c[side]]));
}

/** Cells that light up for a moment after the chat changed them. */
export function useCellFlash(): { flashed: Set<string>; flash: (names: string[]) => void } {
    const [flashed, setFlashed] = useState<Set<string>>(() => new Set());
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flash = useCallback((names: string[]) => {
        if (timer.current) clearTimeout(timer.current);
        setFlashed(new Set(names));
        timer.current = setTimeout(() => { timer.current = null; setFlashed(new Set()); }, FLASH_MS);
    }, []);
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    return { flashed, flash };
}
