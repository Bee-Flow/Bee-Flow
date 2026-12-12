/**
 * The shape of a question: what a measure query or a read of a model table asks of one table, with
 * every value left out. Two questions that differ only in the values they filter on have the same
 * shape, so the question log (questionLog.mts) counts them together and the learning job
 * (speedLearn.mts) can tell which columns an index should hold.
 *
 *   { v: 1, kind: 'measure' | 'list' | 'aggregate', table: <table id>,
 *     filters: [{ col, op }],   op: 'eq' (eq, in) | 'range' (gt, gte, lt, lte, between, a period)
 *                                   | 'null' | 'notnull' | 'other' (anything an index does not serve:
 *                                   neq, notIn, contains, a condition inside an "any" or "not" group)
 *     group: [col], sort: [col], join: [col],    join: the link columns the question follows
 *     grain?: <level>, pipeline?: true }         a measure query only: the finest period it splits a date
 *                                                by (day … year), and whether it needs the pipeline
 *                                                compiler (variants, a range, a top N, several tables),
 *                                                which a summary table does not serve
 *
 * Columns are field keys of the table, each list sorted and without repeats, so the shape is one
 * stable text (`shapeKey`). No value, no viewer, no row is ever part of it.
 */

import { createHash } from 'node:crypto';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { closureOf, isCalc, measuresOf } from '../../core/dataEngine/measures/measureCalc.mts';
import { findTable, type Model, type Table } from '../../core/dataEngine/measures/measurePaths.mts';
import { measureEntryKeys } from '../../core/dataEngine/measures/measureEntry.mts';
import { needsPipeline } from '../../core/dataEngine/measures/measurePipeline.mts';
import { SUMMARY_LEVELS } from '../../core/dataEngine/measures/summaryTables.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export type OpClass = 'eq' | 'range' | 'null' | 'notnull' | 'other';
export type ShapeKind = 'measure' | 'list' | 'aggregate';
export type QuestionShape = {
    v: 1; kind: ShapeKind; table: string;
    filters: Array<{ col: string; op: OpClass }>;
    group: string[]; sort: string[]; join: string[];
    grain?: string; pipeline?: true;
};

const OP_CLASSES: Readonly<Record<string, OpClass>> = Object.freeze({
    eq: 'eq', in: 'eq',
    gt: 'range', gte: 'range', lt: 'range', lte: 'range', between: 'range',
    isNull: 'null', isNotNull: 'notnull',
});

/** The class of a filter op: what an index can do with it. */
export function opClass(op: unknown): OpClass {
    return typeof op === 'string' && Object.hasOwn(OP_CLASSES, op) ? OP_CLASSES[op] : 'other';
}

const sorted = (xs: Iterable<string>): string[] => [...new Set([...xs].filter(Boolean))].sort();

/** A shape with its lists sorted and without repeats (one text per shape, whatever the order asked). */
function normal(s: Omit<QuestionShape, 'v'>): QuestionShape {
    const extra = { ...(s.grain ? { grain: s.grain } : {}), ...(s.pipeline ? { pipeline: true as const } : {}) };
    const seen = new Map<string, OpClass>();
    for (const f of s.filters) {
        const k = `${f.col}\u0000${f.op}`;
        if (f.col && !seen.has(k)) seen.set(k, f.op);
    }
    const filters = [...seen.entries()].map(([k, op]) => ({ col: k.split('\u0000')[0], op }))
        .sort((a, b) => (a.col === b.col ? a.op.localeCompare(b.op) : a.col.localeCompare(b.col)));
    return { v: 1, kind: s.kind, table: s.table, filters, group: sorted(s.group), sort: sorted(s.sort), join: sorted(s.join), ...extra };
}

/** The one text of a shape, and its short hash (the key of the log). */
export function shapeKey(s: QuestionShape): string {
    const extra = s.grain || s.pipeline ? [s.grain ?? null, s.pipeline === true] : [];
    return JSON.stringify([s.v, s.kind, s.table, s.filters.map((f) => [f.col, f.op]), s.group, s.sort, s.join, ...extra]);
}
export function shapeHash(s: QuestionShape): string {
    return createHash('sha256').update(shapeKey(s)).digest('hex').slice(0, 24);
}

/** A field or a path of `table`: the column itself, or the link column a path starts with. */
function columnOf(table: Table, ref: unknown): { col: string; join: boolean } | null {
    const text = str(ref);
    if (!text) return null;
    const dot = text.indexOf('.');
    const head = dot < 0 ? text : text.slice(0, dot);
    const field = (table.fields ?? []).find((f) => f && (f.key === head || f.id === head));
    if (!field || !field.key) return null;
    return { col: field.key, join: dot >= 0 };
}

// ── Measure queries ─────────────────────────────────────────────────────────

/** The base measures a query reads, by the model table they read (a calculation reads its parts). */
function factTables(model: Model, keys: string[]): Map<Table, Obj[]> {
    const all = measuresOf(model);
    const out = new Map<Table, Obj[]>();
    for (const key of closureOf(keys, all)) {
        const m = all.find((x) => x.key === key);
        if (!m || isCalc(m)) continue;
        const table = findTable(model, m.table);
        if (!table || !isModelTable(table as Obj)) continue;
        out.set(table, [...(out.get(table) ?? []), m as Obj]);
    }
    return out;
}

const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** The filters of a measure query on `table`: a condition on a column, or the link a path follows. */
function measureFilters(table: Table, query: Obj, join: string[]): QuestionShape['filters'] {
    const filters: QuestionShape['filters'] = [];
    for (const f of objects(query.filters)) {
        const c = columnOf(table, f.field ?? f.path);
        if (c && c.join) join.push(c.col);
        else if (c) filters.push({ col: c.col, op: opClass(f.op) });
    }
    return filters;
}

/** The finest period a measure query splits a date of `table` by (a summary must keep at least that one). */
function finestLevel(table: Table, query: Obj): string | undefined {
    const levels = objects(query.by)
        .filter((b) => b.date !== undefined && columnOf(table, b.date))
        .map((b) => SUMMARY_LEVELS.indexOf(str(b.level)))
        .filter((i) => i >= 0);
    return levels.length ? SUMMARY_LEVELS[Math.min(...levels)] : undefined;
}

/** The shape a measure query asks of one fact table. */
function measureShapeOf(table: Table, measures: Obj[], query: Obj, pipeline: boolean): QuestionShape {
    const group: string[] = [];
    const join: string[] = [];
    const filters = measureFilters(table, query, join);
    for (const b of objects(query.by)) {
        const c = columnOf(table, b.field ?? b.path ?? b.date);
        if (c) (c.join ? join : group).push(c.col);
    }
    const grain = finestLevel(table, query);
    // A period: the date field of each measure, read as a range.
    const ranged = query.range !== undefined && query.range !== null;
    for (const m of ranged ? measures : []) {
        const c = columnOf(table, m.dateField);
        if (c) filters.push({ col: c.col, op: 'range' });
    }
    return normal({ kind: 'measure', table: String(table.id ?? table.key), filters, group, sort: [], join, ...(grain ? { grain } : {}), ...(pipeline ? { pipeline: true as const } : {}) });
}

/** The shapes of a measure query: one per model table its measures read (none for a query the compiler would refuse). */
export function measureShapes(model: unknown, query: unknown): QuestionShape[] {
    if (!isObject(model) || !isObject(query) || !Array.isArray(query.measures)) return [];
    const pipeline = needsPipeline(model, query);
    return [...factTables(model as Model, measureEntryKeys(query.measures)).entries()].map(([t, ms]) => measureShapeOf(t, ms, query, pipeline));
}

// ── Reads of a model table (lists and aggregates of the query compiler) ─────

/** The leaves of a filter tree, each with whether it sits under an "any" or a "not" group. */
function leaves(filters: unknown, loose: boolean, out: Array<{ leaf: Obj; loose: boolean }>, depth = 0): void {
    if (!Array.isArray(filters) || depth > 8) return;
    for (const entry of filters) {
        if (!isObject(entry)) continue;
        if (Array.isArray(entry.any)) leaves(entry.any, true, out, depth + 1);
        else if (Array.isArray(entry.all)) leaves(entry.all, loose, out, depth + 1);
        else if (entry.not !== undefined) leaves([entry.not], true, out, depth + 1);
        else out.push({ leaf: entry, loose });
    }
}

/** The column a sort or orderBy entry names. */
const sortCols = (table: Table, list: unknown, firstOnly: boolean): string[] => {
    const entries = Array.isArray(list) ? list.filter(isObject) : [];
    return (firstOnly ? entries.slice(0, 1) : entries).map((e) => columnOf(table, e.field)?.col ?? '').filter(Boolean);
};

/** The conditions of a read's filter tree: a leaf under "any" or "not", or against another field, is "other". */
function readFilters(t: Table, descriptor: Obj, join: string[]): QuestionShape['filters'] {
    const all: Array<{ leaf: Obj; loose: boolean }> = [];
    leaves(descriptor.filters, descriptor.match === 'any', all);
    const filters: QuestionShape['filters'] = [];
    for (const { leaf, loose } of all) {
        const c = columnOf(t, leaf.field);
        if (c && c.join) join.push(c.col);
        else if (c) filters.push({ col: c.col, op: loose || leaf.otherField !== undefined ? 'other' : opClass(leaf.op) });
    }
    return filters;
}

/** The shape of a list or an aggregate read of `table` (a model table), from its compiler descriptor. */
export function readShape(table: unknown, kind: 'list' | 'aggregate', descriptor: unknown): QuestionShape | null {
    if (!isObject(table) || !isModelTable(table) || !isObject(descriptor)) return null;
    const t = table as Table;
    const join: string[] = [];
    const filters = readFilters(t, descriptor, join);
    const group: string[] = [];
    for (const g of kind === 'aggregate' ? objects(descriptor.groupBy) : []) {
        const c = columnOf(t, g.field);
        if (c) (g.relatedField !== undefined || c.join ? join : group).push(c.col);
    }
    const sort = Array.isArray(descriptor.orderBy) ? sortCols(t, descriptor.orderBy, false) : sortCols(t, descriptor.sort, true);
    return normal({ kind, table: String(t.id ?? t.key), filters, group, sort: kind === 'list' ? sort : [], join });
}
