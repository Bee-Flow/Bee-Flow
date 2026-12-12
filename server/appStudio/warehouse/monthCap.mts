/**
 * The most parts a table stored per month (monthParts.mts) may have: STUDIO_WH_PARTITION_MAX_PARTS
 * (default 1,200, a hundred years of months; 0: no cap). A table whose rows fall in more months
 * than that stays plain, because the planner slows down over many thousands of parts.
 *
 * THE NOTE. The whole refresh that keeps a table plain for this reason writes the count on the
 * table's date column (a column comment, `months:<n>`). The comment moves with the table at the
 * swap, so a refresh in parts (monthParts.mts shapeChanges) and the Speed panel (modelSpeed.mts)
 * know why the table is plain without counting its months again. A new next table starts without
 * one, so every whole refresh counts afresh, and a raised cap applies at the next whole refresh.
 */

import { envInt } from '../../utils/envNumber.mts';
import type { MonthField } from './monthParts.mts';
import type { Run } from './shadowSwap.mts';

type Obj = Record<string, unknown>;
type Read = (sql: string, params: unknown[]) => Promise<Obj[]>;
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const NOTE = 'months:';

/** The most month parts a table may have (0: no cap). */
export function partitionMaxParts(): number {
    return envInt('STUDIO_WH_PARTITION_MAX_PARTS', 1200, { min: 0 });
}

/** Whether rows in `months` months are too many parts. */
export function overCap(months: number, cap = partitionMaxParts()): boolean {
    return cap > 0 && months > cap;
}

/** Write on `relation`'s date column that its rows fall in `months` months (the header, THE NOTE). */
export async function noteMonths(run: Run, relation: string, f: MonthField, months: number): Promise<void> {
    await run(`COMMENT ON COLUMN ${qi(relation)}.${qi(f.key)} IS '${NOTE}${Math.max(0, Math.floor(months))}'`);
}

/** The months the note on `relation`'s date column counts, or null when it has none. */
export async function notedMonths(read: Read, relation: string, f: MonthField): Promise<number | null> {
    const rows = await read(
        'SELECT pg_catalog.col_description(a.attrelid, a.attnum) AS note FROM pg_catalog.pg_attribute a WHERE a.attrelid = to_regclass(?) AND a.attname = ?',
        [qi(relation), f.key],
    ).catch(() => [] as Obj[]);
    const note = rows[0]?.note;
    if (typeof note !== 'string' || !note.startsWith(NOTE)) return null;
    const n = Number(note.slice(NOTE.length));
    return Number.isInteger(n) && n >= 0 ? n : null;
}

/** What the Speed panel says of a plain table the cap keeps plain: its months and the cap, or null. */
export async function cappedStorage(read: Read, relation: string, f: MonthField | null): Promise<{ months: number; maxParts: number } | null> {
    if (!f) return null;
    const months = await notedMonths(read, relation, f);
    const cap = partitionMaxParts();
    return months !== null && overCap(months, cap) ? { months, maxParts: cap } : null;
}
