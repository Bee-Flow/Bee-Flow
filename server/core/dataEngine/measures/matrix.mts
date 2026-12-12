/**
 * The matrix of a report screen: measures laid out as a table with fields down the side and fields
 * across the top ("revenue by region and by month"). A matrix is a MEASURE READ, never its own query
 * language: it asks the measure engine for the cells (the splits are the rows' and the columns'
 * fields together) and for the totals (the same query with fewer splits), and lays the answers out.
 * Everything that makes a measure read safe holds for each of those reads, unchanged: the fields come
 * from the data model, identifiers are quoted, values are bound, the viewer's access predicate is on
 * every table the statement scans, and the cache key holds the statement, so the layout is in it.
 *
 *   readLayout(read)            the layout a request asks for, or MeasureQueryError
 *   byWithAliases(entries, p)   the entries with answer names of their own (r0, r1, ... / c0, c1, ...)
 *   assembleMatrix(parts)       the answers laid out; MeasureQueryError past the cell cap
 *
 * Pure (no database): appStudio/measureMatrix.mts runs the reads.
 *
 * A TOTAL is the measure computed over the rows it covers, not a sum of the cells above it: a share,
 * an average or a distinct count adds up to nothing, and the number under a column must be the number
 * of that column. For a measure that adds up (a sum, a count) the two are the same, and a test holds
 * them to it.
 */

import { MeasureQueryError } from './measureCompiler.mts';
import { measureLimit } from './measureLimits.mts';
import { isObject } from './measureParts.mts';

type Obj = Record<string, unknown>;

/** Fields down the side, at most. Each level past the first can carry subtotals. */
export const MAX_MATRIX_ROW_FIELDS = 4;
/** Fields across the top, at most. */
export const MAX_MATRIX_COLUMN_FIELDS = 2;

export type MatrixLayout = {
    measures: unknown[]; rows: Obj[]; columns: Obj[];
    /** A "Total" beside the columns and below the rows. */
    totals: boolean;
    /** A subtotal row after each group of the outer row fields. */
    subtotals: boolean;
};

const fail = (message: string): never => { throw new MeasureQueryError(message); };

function byList(value: unknown, what: string, max: number, min: number): Obj[] {
    const list = value === undefined || value === null ? [] : value;
    if (!Array.isArray(list) || list.some((e) => !isObject(e))) return fail(`${what} is a list of { path } or { date, level }`);
    if (list.length < min) return fail(`a matrix needs at least ${min} field in ${what}`);
    if (list.length > max) return fail(`a matrix has at most ${max} fields in ${what}`);
    return list as Obj[];
}

/** The layout of a matrix request. */
export function readLayout(read: Obj): MatrixLayout {
    if (!Array.isArray(read.measures) || read.measures.length === 0) fail('a matrix names the measures it shows');
    const rows = byList(read.rows, 'rows', MAX_MATRIX_ROW_FIELDS, 1);
    const columns = byList(read.columns, 'columns', MAX_MATRIX_COLUMN_FIELDS, 0);
    const splits = measureLimit('byEntries');
    if (rows.length + columns.length > splits) fail(`a matrix splits by at most ${splits} fields in all (STUDIO_MEASURE_MAX_BY on this installation)`);
    return { measures: read.measures as unknown[], rows, columns, totals: read.totals !== false, subtotals: read.subtotals === true && rows.length > 1 };
}

/** The entries with an answer name each: the answer's keys then never depend on how a field is spelled. */
export function byWithAliases(entries: readonly Obj[], prefix: string): Obj[] {
    return entries.map((e, i) => ({ ...e, as: `${prefix}${i}` }));
}

/** One cell of a matrix or one total: the value of each measure column, by the column's key. */
export type Values = Record<string, unknown>;
export type Split = { key: string; name: string; level?: string; kind?: 'by' };

export type MatrixAnswer = {
    kind: 'matrix';
    /** The fields down the side and across the top, as the answer names them. */
    rowFields: Split[]; columnFields: Split[];
    /** The measures, as columns of the answer: key, name, format. */
    measures: Obj[];
    /** The columns across the top, each with its values and a key. A matrix without column fields has one column with no values. */
    columns: Array<{ key: string; at: unknown[] }>;
    rows: Array<{ key: string; at: unknown[]; cells: Record<string, Values>; total?: Values }>;
    /** After the group that starts with `at` (the first `level` fields): the subtotal row. */
    subtotals: Array<{ level: number; at: unknown[]; cells: Record<string, Values>; total?: Values }>;
    /** The row under the matrix: per column, and the grand total. */
    columnTotals?: Record<string, Values>;
    grand?: Values;
    cellCount: number;
};

/** One read's rows with the keys of its splits and measures. */
export type Slice = { rows: Obj[] };
export type MatrixParts = {
    layout: MatrixLayout;
    measureColumns: Obj[];
    rowFields: Split[]; columnFields: Split[];
    /** The cells: one row per (row values, column values). */
    cells: Slice;
    /** Per prefix length k of the row fields (1 .. rows - 1): the rows by the first k fields and the columns, and by the first k alone. */
    subtotalCells: Array<{ level: number; cells: Slice; totals: Slice | null }>;
    /** The rows by every row field alone: the "Total" beside the columns. */
    rowTotals: Slice | null;
    /** The columns alone: the row of totals below. */
    columnTotals: Slice | null;
    /** Everything: the grand total. */
    grand: Slice | null;
};

const keyOf = (values: unknown[]): string => JSON.stringify(values);

/** Numbers in their own order, text by its words ("2" before "10"), empty last. */
export function compareValues(a: unknown, b: unknown): number {
    const empty = (v: unknown): boolean => v === null || v === undefined || v === '';
    if (empty(a) || empty(b)) return empty(a) && empty(b) ? 0 : empty(a) ? 1 : -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), 'en', { numeric: true });
}

const compareTuples = (a: unknown[], b: unknown[]): number => {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
        const c = compareValues(a[i], b[i]);
        if (c !== 0) return c;
    }
    return 0;
};

const valuesOf = (row: Obj, measureKeys: string[]): Values => Object.fromEntries(measureKeys.map((k) => [k, row[k] ?? null]));
const take = (row: Obj, prefix: string, n: number): unknown[] => Array.from({ length: n }, (_, i) => row[`${prefix}${i}`] ?? null);

type Indexed = Map<string, { at: unknown[]; cells: Record<string, Values> }>;

/** Cells by column key, for the rows that share a row key. */
function indexCells(slice: Slice, rowN: number, colN: number, measureKeys: string[]): Indexed {
    const out: Indexed = new Map();
    for (const row of slice.rows) {
        const at = take(row, 'r', rowN);
        const key = keyOf(at);
        let entry = out.get(key);
        if (!entry) { entry = { at, cells: {} }; out.set(key, entry); }
        entry.cells[keyOf(take(row, 'c', colN))] = valuesOf(row, measureKeys);
    }
    return out;
}

const totalsByKey = (slice: Slice | null, prefix: string, n: number, measureKeys: string[]): Map<string, Values> =>
    new Map((slice?.rows ?? []).map((row) => [keyOf(take(row, prefix, n)), valuesOf(row, measureKeys)]));

/** The sentence a matrix over the cap is refused with: what it would hold, and what narrows it. */
function tooLarge(rows: number, columns: number, cap: number): MeasureQueryError {
    return new MeasureQueryError(
        `This matrix would have ${rows} rows and ${columns} columns, more than the ${cap} cells a matrix may hold (STUDIO_REPORT_MATRIX_MAX_CELLS on this installation). Narrow it with a filter or use fewer fields.`,
        'matrix_too_large',
    );
}

/** Lay the answers of the reads out. MeasureQueryError when the matrix would hold more cells than the installation allows. */
export function assembleMatrix(parts: MatrixParts): MatrixAnswer {
    const { layout, rowFields, columnFields } = parts;
    const rowN = rowFields.length;
    const colN = columnFields.length;
    const measureKeys = parts.measureColumns.map((m) => String(m.key));

    const byRow = indexCells(parts.cells, rowN, colN, measureKeys);
    const colMap = new Map<string, unknown[]>();
    for (const row of parts.cells.rows) colMap.set(keyOf(take(row, 'c', colN)), take(row, 'c', colN));
    const found = [...colMap].map(([key, at]) => ({ key, at })).sort((a, b) => compareTuples(a.at, b.at));
    const columns = colN ? found : [{ key: keyOf([]), at: [] as unknown[] }];
    const rowList = [...byRow].map(([key, v]) => ({ key, ...v })).sort((a, b) => compareTuples(a.at, b.at));

    // The cap is on the matrix as it is drawn: every row by every column.
    const cap = measureLimit('matrixCells');
    const cellCount = rowList.length * columns.length;
    if (cap !== Infinity && cellCount > cap) throw tooLarge(rowList.length, columns.length, cap);

    const rowTotals = totalsByKey(parts.rowTotals, 'r', rowN, measureKeys);
    const wantsTotal = layout.totals && colN > 0;
    const rows = rowList.map((r) => ({ key: r.key, at: r.at, cells: r.cells, ...(wantsTotal ? { total: rowTotals.get(r.key) ?? valuesOf({}, measureKeys) } : {}) }));

    const subtotals: MatrixAnswer['subtotals'] = [];
    for (const level of parts.subtotalCells) {
        const cells = indexCells(level.cells, level.level, colN, measureKeys);
        const totals = totalsByKey(level.totals, 'r', level.level, measureKeys);
        for (const [key, v] of [...cells].sort((a, b) => compareTuples(a[1].at, b[1].at))) {
            subtotals.push({ level: level.level, at: v.at, cells: v.cells, ...(wantsTotal ? { total: totals.get(key) ?? valuesOf({}, measureKeys) } : {}) });
        }
    }

    const out: MatrixAnswer = { kind: 'matrix', rowFields, columnFields, measures: parts.measureColumns, columns, rows, subtotals, cellCount };
    if (layout.totals) {
        const colTotals = totalsByKey(parts.columnTotals, 'c', colN, measureKeys);
        out.columnTotals = Object.fromEntries(columns.map((c) => [c.key, colN ? colTotals.get(c.key) ?? valuesOf({}, measureKeys) : parts.grand?.rows[0] ? valuesOf(parts.grand.rows[0], measureKeys) : valuesOf({}, measureKeys)]));
        out.grand = parts.grand?.rows[0] ? valuesOf(parts.grand.rows[0], measureKeys) : valuesOf({}, measureKeys);
    }
    return out;
}
