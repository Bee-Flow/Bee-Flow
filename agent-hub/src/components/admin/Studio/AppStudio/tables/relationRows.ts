import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import { logger } from '@/utils/logger';

import { PAGE_SIZE, listRecords, type RowRecord } from './recordsApi';
import type { RowsField } from './RowsTab.types';

/** The id a relation cell holds, or '' for an empty cell. */
const idOf = (v: unknown): string => (v === null || v === undefined || v === '' ? '' : String(v));

/**
 * The relation cells of the rows tab name the row they point at by its display value. The choices
 * of a relation are one page of its table (useRelationRowsLoader); a cell that points at a row past
 * that page would show a bare id. These are the rows the shown page points at that the choices do
 * not hold yet, per table (only once the choices of that table are loaded), less those `asked`.
 */
function missingRelationIds(fields: RowsField[], rows: RowRecord[], relationRows: Record<string, RowRecord[]>, asked: ReadonlySet<string> = new Set()): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const f of fields) {
        const target = f.type === 'relation' ? f.relation?.table : undefined;
        const loaded = target ? relationRows[target] : undefined;
        if (!target || !loaded) continue;
        const have = new Set(loaded.map((r) => String(r.id)));
        const want = new Set(out[target] || []);
        rows.map((row) => idOf(row[f.key])).filter((id) => id && !have.has(id) && !asked.has(`${target}:${id}`)).forEach((id) => want.add(id));
        if (want.size) out[target] = [...want];
    }
    return out;
}

/** The rows of `target` with these ids, a page at a time; an unreadable page adds nothing. */
async function readByIds(appId: string, target: string, ids: string[]): Promise<RowRecord[]> {
    const found: RowRecord[] = [];
    for (let at = 0; at < ids.length; at += PAGE_SIZE) {
        try {
            found.push(...(await listRecords(appId, target, { limit: PAGE_SIZE, ids: ids.slice(at, at + PAGE_SIZE) })).records);
        } catch (err) { logger.debug('a row that cannot be read keeps showing its id', err); }
    }
    return found;
}

const withRows = (cur: Record<string, RowRecord[]>, target: string, found: RowRecord[]): Record<string, RowRecord[]> => {
    const have = new Set((cur[target] || []).map((r) => String(r.id)));
    const added = found.filter((r) => !have.has(String(r.id)));
    return added.length ? { ...cur, [target]: [...(cur[target] || []), ...added] } : cur;
};

/**
 * Reads the rows `missingRelationIds` names, once each, and adds them to the relation's rows. A read
 * already on its way finishes even when the page changes meanwhile: its rows are merged, never lost.
 */
export function useMissingRelationRows(
    appId: string,
    fields: RowsField[],
    rows: RowRecord[],
    relationRows: Record<string, RowRecord[]>,
    setRelationRows: Dispatch<SetStateAction<Record<string, RowRecord[]>>>,
) {
    const asked = useRef(new Set<string>());
    useEffect(() => {
        const missing = Object.entries(missingRelationIds(fields, rows, relationRows, asked.current));
        if (!appId || !missing.length) return;
        for (const [target, ids] of missing) ids.forEach((id) => asked.current.add(`${target}:${id}`));
        void (async () => {
            for (const [target, ids] of missing) {
                const found = await readByIds(appId, target, ids);
                setRelationRows((cur) => withRows(cur, target, found));
            }
        })();
    }, [appId, fields, rows, relationRows, setRelationRows]);
}
