/**
 * What the test kinds of the data side share (appTests/kinds/{load,recipe,measure}.mts): the caps
 * on the rows a test holds, reading the rows a person gives and expects, the comparison of rows
 * with what ran, the sentence a switched-off warehouse answers with, and the three small helpers
 * that run a statement in the app's test copy and clean up after it.
 *
 * A row a test holds, given or expected, is a test artefact. It is capped (STUDIO_APP_DATA_TEST_ROWS
 * given, STUDIO_APP_DATA_TEST_EXPECT_ROWS expected; 0 = no cap), it sits in the test's own spec (so
 * the erase of a person reaches it, ./testErase.mts), and a failure line shows a column that names
 * a person only as "hidden" (personalFieldsOf): what a failed test says never carries such a value
 * to a screen of the assistant.
 */

import { createRequire } from 'node:module';
import { isObject } from '../mcpRunActionPolicy.mts';
import type { ExpectationResult } from '../appTests/expectations.mts';
import type { Obj, SpecProblem } from '../appTests/testTypes.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

/** STUDIO_APP_DATA_TEST_ROWS: rows a data test is given (default 2000, 0 = no cap). */
export function givenRowsMax(): number {
    return envInt('STUDIO_APP_DATA_TEST_ROWS', 2000, { min: 0 });
}

/** STUDIO_APP_DATA_TEST_EXPECT_ROWS: rows a data test expects (default 2000, 0 = no cap). */
export function expectedRowsMax(): number {
    return envInt('STUDIO_APP_DATA_TEST_EXPECT_ROWS', 2000, { min: 0 });
}

const HIDDEN = '[hidden]';
const COLUMN_RE = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

/** The sentence of a warehouse that is off for this organisation, or null when it is on. */
export async function warehouseRefusal(orgId: string | null): Promise<string | null> {
    const { warehouseAvailability } = nodeRequire('../warehouse/warehouseSwitch.mts') as typeof import('../warehouse/warehouseSwitch.mts');
    const a = await warehouseAvailability(orgId);
    return a.ok ? null : a.message;
}

/** A refusal rather than rows keyed by table names (a table may be called "error"). */
export const isProblem = (v: unknown): v is SpecProblem => isObject(v) && typeof v.error === 'string' && typeof v['key'] === 'string';

const scalar = (v: unknown): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** A list of rows of plain values (text, number, true/false, empty), at most `max` of them (0 = no cap). */
export function readRowList(raw: unknown, where: string, max: number, key: string): Obj[] | SpecProblem {
    const bad = (error: string, values: Record<string, string | number> = {}): SpecProblem => ({ error, key, values: { where, ...values } });
    if (!Array.isArray(raw)) return bad(`${where} is a list of rows: [ { column: value }, ... ].`);
    if (max > 0 && raw.length > max) return bad(`${where} has ${raw.length} rows; a test holds at most ${max} (STUDIO_APP_DATA_TEST_ROWS and STUDIO_APP_DATA_TEST_EXPECT_ROWS).`, { max });
    const out: Obj[] = [];
    for (const [i, r] of raw.entries()) {
        if (!isObject(r) || !Object.keys(r).length) return bad(`${where}[${i}] is a row: { column: value }.`);
        for (const [k, v] of Object.entries(r)) {
            if (!COLUMN_RE.test(k) || !scalar(v)) return bad(`${where}[${i}].${k.slice(0, 40)} is a column name with a plain value (text, number, true or false, empty).`);
        }
        out.push(r);
    }
    return out;
}

/** Rows per table, `{ <table>: [rows] }`, at most the cap in all. */
export function readGivenTables(raw: unknown, where: string): Record<string, Obj[]> | SpecProblem {
    if (raw === undefined || raw === null) return {};
    if (!isObject(raw)) return { error: `${where} holds rows per table: { "<table>": [ { column: value }, ... ] }.`, key: 'studio_tests.err_data_rows_list', values: { where } };
    const out: Record<string, Obj[]> = {};
    const max = givenRowsMax();
    let n = 0;
    for (const [table, rows] of Object.entries(raw)) {
        const list = readRowList(rows, `${where}.${table.slice(0, 60)}`, 0, 'studio_tests.err_data_rows_list');
        if ('error' in list) return list;
        n += list.length;
        out[table] = list;
    }
    if (max > 0 && n > max) return { error: `${where} has ${n} rows; a test is given at most ${max} (STUDIO_APP_DATA_TEST_ROWS).`, key: 'studio_tests.err_data_rows_cap', values: { where, max } };
    return out;
}

export type RowsExpectation = { rows: Obj[]; columns?: string[]; ordered?: boolean };
const ROWS_KEYS: readonly string[] = ['rows', 'columns', 'ordered'];

/** `{ rows, columns?, ordered? }`: the rows a run must give. Without `columns` each expected row names the columns it checks. */
export function readRowsExpectation(raw: unknown, where: string): RowsExpectation | SpecProblem {
    const bad = (error: string): SpecProblem => ({ error, key: 'studio_tests.err_data_expect_rows', values: { where } });
    if (!isObject(raw)) return bad(`${where} is { rows: [ { column: value } ], columns?: [names], ordered?: true }.`);
    const extra = Object.keys(raw).find((k) => !ROWS_KEYS.includes(k));
    if (extra) return bad(`${where}.${extra.slice(0, 40)} is not part of an expectation of rows: it holds ${ROWS_KEYS.join(', ')}.`);
    const rows = readRowList(raw.rows, `${where}.rows`, expectedRowsMax(), 'studio_tests.err_data_rows_list');
    if ('error' in rows) return rows;
    if (raw.columns !== undefined && (!Array.isArray(raw.columns) || raw.columns.some((c) => typeof c !== 'string' || !COLUMN_RE.test(c)))) return bad(`${where}.columns is a list of column names.`);
    if (raw.ordered !== undefined && typeof raw.ordered !== 'boolean') return bad(`${where}.ordered is true or false.`);
    return { rows, ...(Array.isArray(raw.columns) ? { columns: raw.columns as string[] } : {}), ...(raw.ordered === true ? { ordered: true } : {}) };
}

// ── Comparing rows ──────────────────────────────────────────────────────────

const EPSILON = 1e-9;

/** A value as the comparison reads it: numbers and numeric text as numbers, a moment as ISO text, a day as its date. */
function normal(v: unknown): unknown {
    if (v === undefined || v === null || v === '') return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') {
        if (/^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
        const day = /^(\d{4}-\d{2}-\d{2})T00:00:00(\.000)?Z?$/.exec(v);
        return day ? day[1] : v;
    }
    return JSON.stringify(v);
}

function sameValue(want: unknown, got: unknown): boolean {
    const [a, b] = [normal(want), normal(got)];
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
    // A day written as a date matches the moment at its start.
    if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a) && b.startsWith(a)) return true;
    return a === b;
}

const columnsOf = (exp: RowsExpectation, row: Obj): string[] => exp.columns ?? Object.keys(row);
const rowMatches = (exp: RowsExpectation, want: Obj, got: Obj): boolean => columnsOf(exp, want).every((c) => sameValue(want[c], got[c]));

/** A row as a failure line shows it: the compared columns only, a personal one as hidden. */
function shown(row: Obj | null | undefined, columns: string[], personal: ReadonlySet<string>): Obj | null {
    if (!row) return null;
    return Object.fromEntries(columns.map((c) => [c, personal.has(c) ? HIDDEN : (row[c] instanceof Date ? (row[c] as Date).toISOString() : row[c] ?? null)]));
}

const MAX_LINES = 20;

/**
 * The expected rows against the rows a run gave, at `path`: how many rows, then each expected row
 * that nothing matches (or, when order counts, that stands in another place). Whole rows or named
 * columns by the expectation; order only when it asks. At most MAX_LINES lines.
 */
export function compareRows(path: string, exp: RowsExpectation, actual: readonly Obj[], personal: ReadonlySet<string> = new Set()): ExpectationResult[] {
    const out: ExpectationResult[] = [];
    out.push({
        path: `${path}.count`, op: 'eq', expected: exp.rows.length, actual: actual.length, pass: exp.rows.length === actual.length,
        ...(exp.rows.length === actual.length ? {} : { reason: `${actual.length} rows came out; ${exp.rows.length} were expected.`, reasonMsg: { key: 'studio_tests.rows_count', values: { expected: exp.rows.length, actual: actual.length } } }),
    });
    const taken = new Set<number>();
    exp.rows.forEach((want, i) => {
        if (out.length > MAX_LINES) return;
        const cols = columnsOf(exp, want);
        let at = -1;
        if (exp.ordered) at = i < actual.length && rowMatches(exp, want, actual[i]) ? i : -1;
        else at = actual.findIndex((got, j) => !taken.has(j) && rowMatches(exp, want, got));
        if (at >= 0) { taken.add(at); return; }
        const near = exp.ordered ? actual[i] : undefined;
        out.push({
            path: `${path}[${i}]`, op: 'eq', expected: shown(want, cols, personal), actual: shown(near, cols, personal), pass: false,
            reason: exp.ordered ? `Row ${i + 1} is not the row expected in that place.` : `No row like row ${i + 1} of the expected rows.`,
            reasonMsg: { key: exp.ordered ? 'studio_tests.row_in_place' : 'studio_tests.row_missing', values: { n: i + 1 } },
        });
    });
    return out;
}

/** The columns of a table that name a person: a failure line shows them as hidden. */
export function personalColumnsFor(model: unknown, table: unknown): Set<string> {
    try {
        const { personalFieldsOf } = nodeRequire('../warehouse/personalKeys.mts') as typeof import('../warehouse/personalKeys.mts');
        return new Set(Object.keys(personalFieldsOf(model, table)));
    } catch {
        return new Set();
    }
}

/** One number: an expectation on a count (inserted, rejected, rows) as a result line. */
export function countLine(path: string, expected: unknown, actual: number | null, words?: { key: string; en: string }): ExpectationResult {
    const pass = actual !== null && Number(expected) === actual;
    return {
        path, op: 'eq', expected, actual, pass,
        ...(pass || !words ? {} : { reason: words.en.replace('{expected}', String(expected)).replace('{actual}', String(actual)), reasonMsg: { key: words.key, values: { expected: String(expected), actual: String(actual) } } }),
    };
}

/** Whether `raw` is a whole number of at most `max`, 0 or more. */
export function wholeNumber(raw: unknown, max = 1_000_000_000): number | null {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= max ? raw : null;
}

// ── Sums per group ──────────────────────────────────────────────────────────

/** `{ column, by?, is }`: the sum of a column (per group of another column) a run must give. */
export type TotalExpectation = { column: string; by?: string; is: number | Record<string, number> };
const MAX_TOTALS = 20;

export function readTotals(raw: unknown, where: string): TotalExpectation[] | SpecProblem {
    const bad = (error: string): SpecProblem => ({ error, key: 'studio_tests.err_data_totals', values: { where } });
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TOTALS) return bad(`${where} is a list of 1-${MAX_TOTALS} sums: { column, by?, is }.`);
    const out: TotalExpectation[] = [];
    for (const [i, e] of raw.entries()) {
        if (!isObject(e) || typeof e.column !== 'string' || !COLUMN_RE.test(e.column) || (e.by !== undefined && (typeof e.by !== 'string' || !COLUMN_RE.test(e.by)))) return bad(`${where}[${i}] is { column, by?, is }.`);
        const groups = isObject(e.is) && Object.values(e.is).every((v) => typeof v === 'number');
        if (e.by === undefined ? typeof e.is !== 'number' : !groups) return bad(`${where}[${i}].is is a number, or { <group>: number } when it is per group (by).`);
        out.push({ column: e.column, ...(e.by ? { by: e.by } : {}), is: e.is as TotalExpectation['is'] });
    }
    return out;
}

/** The sum of `column` over `rows`, per group of `by` (one group, '', without it). */
function sumsOf(t: TotalExpectation, rows: readonly Obj[]): Map<string, number> {
    const sums = new Map<string, number>();
    for (const row of rows) {
        const group = t.by ? String(normal(row[t.by]) ?? '') : '';
        sums.set(group, (sums.get(group) ?? 0) + (Number(normal(row[t.column])) || 0));
    }
    return sums;
}

/** The lines of one expected sum: the groups that differ, in a line of their own. */
function totalGroupLines(path: string, t: TotalExpectation, sums: Map<string, number>): ExpectationResult[] {
    const want: Record<string, number> = typeof t.is === 'number' ? { '': t.is } : t.is;
    const groups = new Set([...Object.keys(want), ...(t.by ? sums.keys() : [])]);
    const out: ExpectationResult[] = [];
    for (const g of [...groups].slice(0, MAX_LINES)) {
        const wanted = want[g] ?? null;
        const got = sums.get(g) ?? 0;
        if (wanted !== null && sameValue(wanted, got)) continue;
        const named = t.by ? `${t.column} of ${g || '(empty)'}` : t.column;
        out.push({
            path: `${path}${t.by ? `.${g}` : ''}`, op: 'eq', expected: wanted, actual: got, pass: false,
            reason: wanted === null ? `The sum of ${named} has a group nobody expected.` : `The sum of ${named} is ${got}; ${wanted} was expected.`,
            reasonMsg: { key: wanted === null ? 'studio_tests.total_unexpected' : 'studio_tests.total_differs', values: { name: named, expected: String(wanted), actual: String(got) } },
        });
    }
    return out;
}

/** The sums a run must give against the rows it gave: one line per sum, per group when it is by group. */
export function totalLines(path: string, totals: readonly TotalExpectation[], actual: readonly Obj[]): ExpectationResult[] {
    const out: ExpectationResult[] = [];
    totals.forEach((t, i) => {
        const sums = sumsOf(t, actual);
        const lines = totalGroupLines(`${path}[${i}]`, t, sums);
        out.push(...(lines.length ? lines : [{ path: `${path}[${i}]`, op: 'eq', expected: t.is, actual: typeof t.is === 'number' ? sums.get('') ?? 0 : Object.fromEntries(sums), pass: true }]));
    });
    return out;
}
