/**
 * The row filter of a mailbox file import (`fileImport.rowFilter`), the pure half of its editor:
 * why a filter cannot run, and what it does to the rows of the file that was looked at, worked out
 * here with the same shared engine the server runs (server/appStudio/mailboxFileImportFilter.mts
 * holds the rules). The server has the last word: a row read from the file there keeps its numbers
 * and dates, where the sample shows them as text.
 */
import { compile, evaluate } from '@shared/expr/engine.mjs';

import type { TranslateFn } from '@/hooks/useTranslation';

/** The longest filter a setting holds (MAX_ROW_FILTER_CHARS on the server). */
export const MAX_ROW_FILTER_CHARS = 8000;
/** The example the help line and the empty editor show. */
export const ROW_FILTER_EXAMPLE = 'pick(row.Description, ["SWITCH", "SOCKET"]) != null';

const ROOTS = new Set(['row', 'fields']);

function compiled(text: string): { ast: unknown; refs: string[] } | { error: string; at: number | null } {
    try {
        return compile(text) as { ast: unknown; refs: string[] };
    } catch (e) {
        const at = (e as { index?: unknown }).index;
        return { error: e instanceof Error ? e.message : String(e), at: typeof at === 'number' ? at + 1 : null };
    }
}

/** Why the filter cannot run, as one sentence, or null (an empty filter is none: every row is imported). */
export function rowFilterError(text: string, t: TranslateFn): string | null {
    if (!text.trim()) return null;
    if (text.length > MAX_ROW_FILTER_CHARS) return t('studio_mail_import.filter_too_long', 'The filter holds at most {max} characters.', { max: MAX_ROW_FILTER_CHARS });
    const c = compiled(text);
    if ('error' in c) {
        return c.at === null
            ? t('studio_mail_import.filter_unreadable', 'The filter cannot be read: {error}', { error: c.error })
            : t('studio_mail_import.filter_unreadable_at', 'The filter cannot be read: {error} (at character {at})', { error: c.error, at: c.at });
    }
    const stray = c.refs.find((r) => !ROOTS.has(r));
    return stray ? t('studio_mail_import.filter_stray', 'The filter reads "{name}"; it reads row.<column in the file> and fields.<field key>.', { name: stray }) : null;
}

/** Whether a filter's value keeps its row: true, or any value that is not empty, 0 or false. */
export function filterKeeps(value: unknown): boolean {
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
}

/** A cell of the sample as the filter sees it: empty is null, a plain number is a number. */
function sampleValue(cell: string | undefined): string | number | null {
    if (cell === undefined || cell === '') return null;
    const n = Number(cell);
    return cell.trim() !== '' && Number.isFinite(n) && String(n) === cell.trim() ? n : cell;
}

/** One sample row by the column names of the header (the first column of a name wins). */
export function sampleRowByHeader(header: string[], cells: string[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    header.forEach((h, i) => {
        const name = String(h ?? '').trim();
        if (name && !Object.hasOwn(out, name)) out[name] = sampleValue(cells[i]);
    });
    return out;
}

/** What the filter does to one row: kept or not, and the reason when it failed (a failed row is left out). */
export interface FilterOutcome { kept: boolean; error: string | null }

/**
 * The filter on the rows of the looked-at file. `byField`: the same rows by field key, for a
 * filter that reads `fields`. Null while the filter is empty or cannot be read.
 */
export function filterSampleRows(text: string, header: string[], rows: string[][], byField: Array<Record<string, string>>): FilterOutcome[] | null {
    if (!text.trim()) return null;
    const c = compiled(text);
    if ('error' in c || c.refs.some((r) => !ROOTS.has(r))) return null;
    return rows.map((cells, i) => {
        const fields = Object.fromEntries(Object.entries(byField[i] || {}).map(([k, v]) => [k, sampleValue(v)]));
        try {
            return { kept: filterKeeps(evaluate(c.ast, { row: sampleRowByHeader(header, cells), fields })), error: null };
        } catch (e) {
            return { kept: false, error: e instanceof Error ? e.message : String(e) };
        }
    });
}
