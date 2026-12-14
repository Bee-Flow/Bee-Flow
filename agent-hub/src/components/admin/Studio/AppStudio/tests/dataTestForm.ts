/**
 * The simple form of a data test (server appStudio/appTests/kinds/{load,recipe,measure}.mts): the rows
 * a person gives and the rows they expect, as grids of cells typed as a person types them, plus a few
 * counts. Pure: the form reads a spec into these texts and writes them back into the spec, keeping
 * what it does not show (sums, hidden measures, the question's filters).
 */
import type { DataInfo, DataField, DataMeasure, DataRecipe, DataSource } from './testsApi';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type DataKind = 'load' | 'recipe' | 'measure';
export const DATA_KINDS: readonly DataKind[] = ['load', 'recipe', 'measure'];
export type Cells = string[][];

export interface DataForm {
    target: string;
    /** The rows given, per table: the source rows (key "input") of a load, a raw table per key of a recipe, the measure's table. */
    given: Record<string, Cells>;
    expected: Cells;
    ordered: boolean;
    count: string;
    inserted: string;
    rejected: string;
    as: string;
    splitBy: string;
    /** A measure test: the measure must stay out of the persona's answer. */
    hidden: boolean;
    /** A recipe test: the sums the result must come to. */
    totals: TotalForm[];
}

/** One sum: the column, the column it is per group of (empty: the whole table) and what it must be (a number, or one `group = number` per line). */
export interface TotalForm { column: string; by: string; is: string }

/** A table of rows the person gives: where its rows are kept in the spec, its name and its columns. */
export interface GivenTable { key: string; name: string; fields: DataField[] }
export interface Column { key: string; name: string; type: string }

/** The kinds the app can be tested with, from what it holds. */
export function dataKindsOf(data: DataInfo | undefined): DataKind[] {
    return DATA_KINDS.filter((k) => (k === 'load' ? data?.sources : k === 'recipe' ? data?.recipes : data?.measures)?.length);
}

export function targetsOf(kind: DataKind, data: DataInfo | undefined): Array<{ key: string; name: string }> {
    if (kind === 'load') return (data?.sources ?? []).map((s) => ({ key: s.id, name: s.name }));
    if (kind === 'recipe') return (data?.recipes ?? []).map((r) => ({ key: r.key, name: r.name }));
    return (data?.measures ?? []).map((m) => ({ key: m.key, name: m.name }));
}

const sourceOf = (data: DataInfo | undefined, key: string): DataSource | undefined => data?.sources.find((s) => s.id === key);
const recipeOf = (data: DataInfo | undefined, key: string): DataRecipe | undefined => data?.recipes.find((r) => r.key === key);
const measureOf = (data: DataInfo | undefined, key: string): DataMeasure | undefined => data?.measures.find((m) => m.key === key);

/** The tables whose rows the person gives for this target. */
export function givenTablesOf(kind: DataKind, target: string, data: DataInfo | undefined): GivenTable[] {
    if (kind === 'load') {
        const s = sourceOf(data, target);
        return s ? [{ key: 'input', name: s.table || s.name, fields: s.fields }] : [];
    }
    if (kind === 'recipe') return (recipeOf(data, target)?.inputs ?? []).map((i) => ({ key: i.key, name: i.name, fields: i.fields }));
    const m = measureOf(data, target);
    return m && m.table ? [{ key: m.table, name: m.tableName || m.table, fields: m.fields }] : [];
}

/** The columns of the rows the person expects. */
export function expectedColumnsOf(kind: DataKind, target: string, data: DataInfo | undefined, splitBy: string, keyLabel: string): Column[] {
    if (kind === 'load') return [{ key: '_key', name: keyLabel, type: 'text' }, ...(sourceOf(data, target)?.fields ?? [])];
    if (kind === 'recipe') return recipeOf(data, target)?.fields ?? [];
    const m = measureOf(data, target);
    if (!m) return [];
    const split = m.fields.find((f) => f.key === splitBy);
    return [...(split ? [split] : []), { key: m.key, name: m.name, type: 'number' }];
}

export function emptyForm(kind: DataKind, target: string, data: DataInfo | undefined): DataForm {
    const given: Record<string, Cells> = {};
    for (const t of givenTablesOf(kind, target, data)) given[t.key] = [t.fields.map(() => '')];
    return { target, given, expected: [[]], ordered: false, count: '', inserted: '', rejected: '', as: '', splitBy: '', hidden: false, totals: [] };
}

// ── cells and rows ──────────────────────────────────────────────────────────

const NUMBER = /^-?\d+([.,]\d+)?$/;

function valueOf(text: string, type: string, parse: boolean): string | number {
    const v = text.trim();
    return parse && type === 'number' && NUMBER.test(v) ? Number(v.replace(',', '.')) : v;
}

/** Rows of cells as rows of values: an empty cell is left out, an empty row is dropped, a number as a number where asked. */
function rowsOf(cells: Cells, columns: Column[], parse: boolean): Obj[] {
    const out: Obj[] = [];
    for (const row of cells) {
        const entry: Obj = {};
        columns.forEach((c, i) => { if ((row[i] ?? '').trim() !== '') entry[c.key] = valueOf(row[i], c.type, parse); });
        if (Object.keys(entry).length) out.push(entry);
    }
    return out;
}

const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** Rows of values as rows of cells over `columns`; a column the form does not know shows no cell. */
function cellsOf(rows: unknown, columns: Column[]): Cells {
    const list = Array.isArray(rows) ? rows.filter(isObj) : [];
    return list.map((r) => columns.map((c) => text(r[c.key])));
}

// ── spec <-> form ───────────────────────────────────────────────────────────

const EXPECT_OWN: Record<DataKind, string[]> = { load: ['inserted', 'rejected', 'rows'], recipe: ['count', 'rows', 'totals'], measure: ['rows', 'hidden'] };

/** The sums of the form as the spec holds them; one that is not filled in is left out. */
function totalsOf(totals: TotalForm[]): Obj[] {
    const out: Obj[] = [];
    for (const t of totals) {
        if (!t.column || !t.is.trim()) continue;
        if (!t.by) { if (NUMBER.test(t.is.trim())) out.push({ column: t.column, is: Number(t.is.trim().replace(',', '.')) }); continue; }
        const groups: Obj = {};
        for (const line of t.is.split('\n')) {
            const at = line.lastIndexOf('=');
            const value = line.slice(at + 1).trim();
            if (at > 0 && NUMBER.test(value)) groups[line.slice(0, at).trim()] = Number(value.replace(',', '.'));
        }
        if (Object.keys(groups).length) out.push({ column: t.column, by: t.by, is: groups });
    }
    return out;
}

/** A saved sum as the lines of the form. */
function totalForms(raw: unknown): TotalForm[] {
    return (Array.isArray(raw) ? raw : []).filter(isObj).map((t) => ({
        column: text(t.column), by: text(t.by),
        is: isObj(t.is) ? Object.entries(t.is).map(([g, v]) => `${g} = ${text(v)}`).join('\n') : text(t.is),
    }));
}

function countOf(raw: string): number | null {
    const v = raw.trim();
    return /^\d+$/.test(v) ? Number(v) : null;
}

/** A count that is not a whole number: the form says so before it saves. */
export function badCount(form: DataForm): boolean {
    return [form.count, form.inserted, form.rejected].some((c) => c.trim() !== '' && countOf(c) === null);
}

/** The rows given, written into the spec where the kind keeps them. */
function withGiven(spec: Obj, kind: DataKind, form: DataForm, data: DataInfo | undefined): void {
    const tables = givenTablesOf(kind, form.target, data);
    const given = Object.fromEntries(tables.map((t) => [t.key, rowsOf(form.given[t.key] ?? [], t.fields, kind !== 'load')]).filter(([, rows]) => (rows as Obj[]).length));
    if (kind === 'load') spec.input = given.input ?? [];
    else if (Object.keys(given).length || kind === 'recipe') spec.given = given;
    else delete spec.given;
}

/** The counts and the hidden measure the form shows, written into `expect`. */
function withCounts(expect: Obj, base: Obj, kind: DataKind, form: DataForm): void {
    if (kind === 'measure') {
        const others = (isObj(base.expect) && Array.isArray(base.expect.hidden) ? base.expect.hidden : []).filter((k) => k !== form.target);
        const hidden = form.hidden ? [...others, form.target] : others;
        if (hidden.length) expect.hidden = hidden;
    }
    if (kind === 'recipe' && countOf(form.count) !== null) expect.count = countOf(form.count);
    if (kind === 'recipe' && totalsOf(form.totals).length) expect.totals = totalsOf(form.totals);
    if (kind === 'load') for (const k of ['inserted', 'rejected'] as const) if (countOf(form[k]) !== null) expect[k] = countOf(form[k]);
}

/** The expectations the form shows, written over the ones of `base` it does not. */
function expectOf(base: Obj, kind: DataKind, form: DataForm, data: DataInfo | undefined, keyLabel: string): Obj {
    const expect: Obj = Object.fromEntries(Object.entries(isObj(base.expect) ? base.expect : {}).filter(([k]) => !EXPECT_OWN[kind].includes(k)));
    const rows = rowsOf(form.expected, expectedColumnsOf(kind, form.target, data, form.splitBy, keyLabel), true);
    const prior = isObj(base.expect) && isObj(base.expect.rows) ? base.expect.rows : {};
    if (rows.length) expect.rows = { ...Object.fromEntries(Object.entries(prior).filter(([k]) => k === 'columns')), rows, ...(form.ordered ? { ordered: true } : {}) };
    withCounts(expect, base, kind, form);
    return expect;
}

/** Who asks and how the answer is split: the measure test's own parts. */
function withQuestion(spec: Obj, base: Obj, form: DataForm): void {
    const query: Obj = { ...(isObj(base.query) ? base.query : {}) };
    if (form.splitBy) query.by = [{ field: form.splitBy }];
    else delete query.by;
    if (Object.keys(query).length) spec.query = query;
    else delete spec.query;
    if (form.as.trim()) spec.as = `persona:${form.as.trim()}`;
    else delete spec.as;
}

/** The spec the form writes: its own parts replaced, every other part of `base` kept. */
export function specOf(kind: DataKind, base: Obj, form: DataForm, data: DataInfo | undefined, keyLabel = ''): Obj {
    const spec: Obj = { ...base };
    withGiven(spec, kind, form, data);
    spec.expect = expectOf(base, kind, form, data, keyLabel);
    if (kind === 'measure') withQuestion(spec, base, form);
    return spec;
}

/** The rows the spec gives, as the cells of each grid (a grid with no row keeps one blank row). */
function givenCells(kind: DataKind, target: string, spec: Obj, data: DataInfo | undefined): Record<string, Cells> {
    const given = kind === 'load' ? { input: spec.input } : isObj(spec.given) ? spec.given : {};
    const out: Record<string, Cells> = {};
    for (const t of givenTablesOf(kind, target, data)) {
        const cells = cellsOf(given[t.key], t.fields);
        out[t.key] = cells.length ? cells : [t.fields.map(() => '')];
    }
    return out;
}

/** The form of a saved spec. */
export function formOf(kind: DataKind, target: string, spec: Obj, data: DataInfo | undefined, keyLabel = ''): DataForm {
    const expect = isObj(spec.expect) ? spec.expect : {};
    const query = isObj(spec.query) ? spec.query : {};
    const by = Array.isArray(query.by) && isObj(query.by[0]) && typeof query.by[0].field === 'string' ? query.by[0].field : '';
    const splitBy = kind === 'measure' ? by : '';
    const rows = isObj(expect.rows) ? expect.rows : {};
    const expectedCells = cellsOf(rows.rows, expectedColumnsOf(kind, target, data, splitBy, keyLabel));
    return {
        target, splitBy, given: givenCells(kind, target, spec, data),
        expected: expectedCells.length ? expectedCells : [[]],
        ordered: rows.ordered === true,
        count: text(expect.count), inserted: text(expect.inserted), rejected: text(expect.rejected),
        as: typeof spec.as === 'string' ? spec.as.replace(/^persona:/, '') : '',
        hidden: Array.isArray(expect.hidden) && expect.hidden.includes(target),
        totals: totalForms(expect.totals),
    };
}
