/**
 * A mailbox connector's file import, THE ROW FILTER (`fileImport.rowFilter`): an expression of the
 * shared formula language (shared/expr, the same one a split formula is written in) that decides
 * per row of a file whether it goes into the table. A row the filter leaves out is never written
 * and never reaches the table's derive rules.
 *
 * What the filter reads:
 *   row     the row of the file, by the column names as they stand in the file's header row:
 *           `row.Description`, `row["Net price"]`. Values as the file holds them (text, a number,
 *           true/false; a date as its ISO text); an empty cell is null.
 *   fields  the same row as the table would get it, by field key (`fields.price`), after the
 *           columns are mapped onto the fields; a cell that does not fit its field is null.
 *
 * The verdict: a row is kept when the filter gives true, or any value that is not empty, 0 or
 * false (`pick(row.Description, ["SWITCH", "SOCKET"])` alone keeps the rows where it finds one).
 * false and null leave the row out. A filter that fails on a row leaves that row out as well and
 * counts it as a filter error, with its row number and the reason; it never fails the file.
 *
 * The filter is compiled once per read of a file; the counts are of that read.
 */

import { compile as compileExpr, evaluate } from '../shared/expr/engine.mjs';
import { envInt } from '../utils/envNumber.mts';

type Obj = Record<string, unknown>;
type Cell = string | number | boolean | Date | null;

/** The longest filter a setting holds. */
export const MAX_ROW_FILTER_CHARS = 8000;
/** The names a filter may start a path with. */
const FILTER_ROOTS: readonly string[] = ['row', 'fields'];
/** The longest reason a filter error keeps. */
const REASON_MAX = 160;
/** STUDIO_MAIL_IMPORT_FILTER_SAMPLE: the filter errors a file keeps to show, at most (0 = none). */
const DEFAULT_FILTER_SAMPLE = 20;

/** One row the filter failed on: the row of the file (from 1, below the header) and why. */
export type FilterFailure = { row: number; reason: string };

/** Why the text of a row filter cannot run, as a sentence, or null. */
export function rowFilterProblem(text: unknown): string | null {
    if (typeof text !== 'string' || !text.trim()) return 'the filter must be a formula that gives true for the rows to keep, like pick(row.Description, ["SWITCH", "SOCKET"]) != null';
    if (text.length > MAX_ROW_FILTER_CHARS) return `the filter is ${text.length} characters; the most it holds is ${MAX_ROW_FILTER_CHARS}`;
    let refs: string[];
    try { refs = (compileExpr(text) as { refs: string[] }).refs; } catch (e) {
        const at = (e as { index?: unknown }).index;
        return `the filter cannot be read: ${e instanceof Error ? e.message : String(e)}${typeof at === 'number' ? ` (at character ${at + 1})` : ''}`;
    }
    const stray = refs.find((r) => !FILTER_ROOTS.includes(r));
    return stray ? `the filter reads "${stray}"; it reads row.<column in the file> and fields.<field key>, nothing else` : null;
}

/** Whether a filter's value keeps its row (see the header). */
export function filterKeeps(value: unknown): boolean {
    if (Array.isArray(value)) return value.length > 0;
    return Boolean(value);
}

/** A cell as the filter sees it. */
function filterValue(cell: Cell | undefined): string | number | boolean | null {
    if (cell === undefined || cell === null || cell === '') return null;
    if (cell instanceof Date) {
        const iso = cell.toISOString();
        return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
    }
    return cell;
}

/** One row of the file by its column names (the first column of a name wins; a column without one is left out). */
export function rowByHeader(header: readonly Cell[], cells: readonly Cell[]): Obj {
    const out: Obj = {};
    header.forEach((h, i) => {
        const name = h === null || h === undefined ? '' : String(h).trim();
        if (name && !Object.hasOwn(out, name)) out[name] = filterValue(cells[i]);
    });
    return out;
}

/** The filter's verdict on one batch: the indexes of the rows it keeps, and each one's row of the file (from 1). */
export type FilterVerdict = { kept: number[]; positions: number[] };

export type RowFilter = {
    /** The filter reads `fields`: the batch is mapped onto the fields before it is judged. */
    readsFields: boolean;
    /** Judge one batch. `fieldRows` gives the batch by field key (asked only when the filter reads it). */
    judge: (cells: Cell[][], header: readonly Cell[], fieldRows: () => Obj[]) => FilterVerdict;
    /** Rows left out so far (filter errors included). */
    skipped: () => number;
    /** Rows the filter failed on so far. */
    errors: () => number;
    /** The first of those, with their row of the file. */
    failures: () => FilterFailure[];
};

/** The row filter of an import setting for one read of a file, or null when it has none. */
export function openRowFilter(fi: { rowFilter?: unknown } | null | undefined): RowFilter | null {
    const text = fi?.rowFilter;
    if (typeof text !== 'string' || !text.trim()) return null;
    const { ast, refs } = compileExpr(text) as { ast: unknown; refs: string[] };
    const readsFields = refs.includes('fields');
    const keep = envInt('STUDIO_MAIL_IMPORT_FILTER_SAMPLE', DEFAULT_FILTER_SAMPLE, { min: 0 });
    const kept: FilterFailure[] = [];
    let seen = 0;
    let skipped = 0;
    let errors = 0;
    const one = (row: Obj, fields: Obj | null, at: number): boolean => {
        try {
            return filterKeeps(evaluate(ast, fields ? { row, fields } : { row }));
        } catch (e) {
            errors += 1;
            if (kept.length < keep) kept.push({ row: at, reason: (e instanceof Error ? e.message : String(e)).slice(0, REASON_MAX) });
            return false;
        }
    };
    return {
        readsFields,
        judge: (cells, header, fieldRows) => {
            const byField = readsFields ? fieldRows() : null;
            const verdict: FilterVerdict = { kept: [], positions: [] };
            cells.forEach((row, i) => {
                const at = seen + i + 1;
                if (one(rowByHeader(header, row), byField ? byField[i] || {} : null, at)) { verdict.kept.push(i); verdict.positions.push(at); } else skipped += 1;
            });
            seen += cells.length;
            return verdict;
        },
        skipped: () => skipped,
        errors: () => errors,
        failures: () => kept.slice(),
    };
}

/** What a filter did in one read: rows left out, rows it failed on, the first of those. */
export type FilterTally = { skipped: number; errors: number; failures: FilterFailure[] };

/** What the row filter of a read did so far; null without a filter. */
export function filterTally(filter: RowFilter | null): FilterTally | null {
    return filter ? { skipped: filter.skipped(), errors: filter.errors(), failures: filter.failures() } : null;
}

/** A filter's tally as the import log's counts keep it: nothing without a filter. */
export function filterCounts(f: FilterTally | null): { filtered?: number; filterErrors?: number; filterFailures?: FilterFailure[] } {
    if (!f) return {};
    return { filtered: f.skipped, filterErrors: f.errors, ...(f.failures.length ? { filterFailures: f.failures } : {}) };
}
