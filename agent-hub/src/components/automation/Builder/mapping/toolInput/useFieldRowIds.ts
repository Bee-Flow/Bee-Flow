import { useState } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

type RowIds = { ids: Map<string, number>; sequence: number };

function reconcile(names: string[], previous?: RowIds): RowIds {
    const ids = new Map<string, number>();
    let sequence = previous?.sequence ?? 0;
    for (const name of names) ids.set(name, previous?.ids.get(name) ?? ++sequence);
    return { ids, sequence };
}

/** Renaming on blur must not unmount the element that Tab is moving to.
 * Carry the row id through the controlled change. A later field that
 * reuses the old name receives a fresh id. */
export function useFieldRowIds(inputs: Record<string, unknown>) {
    const names = Object.keys(inputs);
    const [rows, setRows] = useState(() => reconcile(names));
    useAdjustOnChange([JSON.stringify(names)], () => setRows(before => reconcile(names, before)));
    function rename(key: string, nextKey: string) {
        if (key === nextKey) return;
        setRows(before => {
            const id = before.ids.get(key);
            if (id == null || before.ids.has(nextKey)) return before;
            const ids = new Map(before.ids);
            ids.delete(key);
            ids.set(nextKey, id);
            return { ids, sequence: before.sequence };
        });
    }
    return { ids: rows.ids, rename };
}
