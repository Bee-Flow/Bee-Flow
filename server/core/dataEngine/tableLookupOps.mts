/**
 * Table lookup (./tableLookup.mts): the calls that ask ABOUT a table instead of for
 * its rows, checked against the columns the reader may use.
 *
 *   describe: true | [columns]          what each column holds (the profile)
 *   find_values: { terms, columns? }    the stored values that look like some words
 *   aggregate: { op, field?, group_by? } a count, sum, avg, min, max or countDistinct
 *
 * Each runs under the call's search and filters (tableLookupOpsRun.mts) and never
 * with `lookups` or `distinct`.
 */

import {
    LOOKUP_AGG_FNS, MAX_GROUP_COLUMNS, MAX_VALUE_COLUMNS, MAX_VALUE_TERMS, columnField, isObj,
} from './tableLookupShape.mts';
import type { LookupField, LookupOp, LookupTarget, Obj } from './tableLookupShape.mts';

type Parsed<T> = { ok: T } | { error: string };

const NUMERIC_TYPES = new Set(['number', 'integer', 'autonumber']);
/** Columns a group or a min/max may use: no long text, files or lists. */
const UNGROUPABLE_TYPES = new Set(['richtext', 'json', 'multiselect', 'file']);

const isGiven = (v: unknown): boolean => v !== undefined && v !== null && v !== false;

/** A column whose values are one stored piece of text a person filters with eq (text, select, a stored computed text). */
export function isValueColumn(field: LookupField | undefined): boolean {
    if (!field) return false;
    if (field.type === 'text' || field.type === 'select') return true;
    return field.type === 'computed' && !!field.computed && field.computed.stored === true && (!field.computed.type || field.computed.type === 'text');
}

export function isNumericColumn(field: LookupField | undefined): boolean {
    if (!field) return false;
    if (NUMERIC_TYPES.has(String(field.type))) return true;
    return field.type === 'computed' && !!field.computed && (field.computed.type === 'number' || field.computed.type === 'integer');
}

/** Plain columns of the table (not `<prefix>.<field>` of a details table). */
const ownColumns = (columns: string[]): string[] => columns.filter((k) => !k.includes('.'));

function parseDescribe(raw: unknown, columns: string[]): Parsed<LookupOp> {
    if (raw === true || raw === 'true') return { ok: { kind: 'describe', columns } };
    const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : null);
    if (!list) return { error: '`describe` is true or a list of columns.' };
    const out: string[] = [];
    for (const k of list) {
        if (typeof k !== 'string' || !columns.includes(k)) return { error: `"${String(k)}" is not a column of this table you may read. Available: ${columns.join(', ')}.` };
        if (!out.includes(k)) out.push(k);
    }
    return { ok: { kind: 'describe', columns: out.length ? out : columns } };
}

function termsOf(raw: unknown): string[] {
    const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : []);
    const out: string[] = [];
    for (const t of list) {
        const s = typeof t === 'string' || typeof t === 'number' ? String(t).trim().slice(0, 100) : '';
        if (s && !out.includes(s)) out.push(s);
    }
    return out;
}

function parseFindValues(raw: unknown, target: Pick<LookupTarget, 'tableMeta' | 'details'>, columns: string[]): Parsed<LookupOp> {
    const spec: Obj = isObj(raw) ? raw : { terms: raw };
    const terms = termsOf(spec.terms);
    if (!terms.length) return { error: 'find_values needs terms: the words or values to look for.' };
    if (terms.length > MAX_VALUE_TERMS) return { error: `find_values takes at most ${MAX_VALUE_TERMS} terms per call.` };
    const valueColumns = ownColumns(columns).filter((k) => isValueColumn(columnField(target, k)));
    if (!isGiven(spec.columns)) {
        if (!valueColumns.length) return { error: 'This table has no text or select columns to look for values in.' };
        return { ok: { kind: 'find_values', terms, columns: valueColumns.slice(0, MAX_VALUE_COLUMNS), named: false } };
    }
    const named = Array.isArray(spec.columns) ? spec.columns : [spec.columns];
    const out: string[] = [];
    for (const k of named) {
        if (typeof k !== 'string' || !valueColumns.includes(k)) {
            return { error: `"${String(k)}" is not a text or select column you may read. Available: ${valueColumns.join(', ')}.` };
        }
        if (!out.includes(k)) out.push(k);
    }
    if (out.length > MAX_VALUE_COLUMNS) return { error: `find_values looks in at most ${MAX_VALUE_COLUMNS} columns per call.` };
    return { ok: { kind: 'find_values', terms, columns: out, named: true } };
}

function parseGroupBy(raw: unknown, target: Pick<LookupTarget, 'tableMeta' | 'details'>, columns: string[]): Parsed<string[]> {
    if (!isGiven(raw)) return { ok: [] };
    const list = Array.isArray(raw) ? raw : [raw];
    if (list.length > MAX_GROUP_COLUMNS) return { error: `group_by takes at most ${MAX_GROUP_COLUMNS} columns.` };
    const out: string[] = [];
    for (const k of list) {
        const ok = typeof k === 'string' && ownColumns(columns).includes(k) && !UNGROUPABLE_TYPES.has(String(columnField(target, k)?.type));
        if (!ok) return { error: `"${String(k)}" cannot be grouped by: name a column of this table (not long text, a list or a details column).` };
        if (!out.includes(k)) out.push(k);
    }
    return { ok: out };
}

/** The column an aggregate folds: null for none (count, or "*"). */
function aggregateField(raw: unknown, fn: string, target: Pick<LookupTarget, 'tableMeta' | 'details'>, columns: string[]): Parsed<string | null> {
    if (!isGiven(raw) || raw === '*') return { ok: null };
    const f = typeof raw === 'string' && ownColumns(columns).includes(raw) ? columnField(target, raw) : undefined;
    if (!f || UNGROUPABLE_TYPES.has(String(f.type))) return { error: `"${String(raw)}" is not a column of this table that can be folded.` };
    if ((fn === 'sum' || fn === 'avg') && !isNumericColumn(f)) return { error: `${fn} needs a number column; "${String(raw)}" is ${f.type}.` };
    return { ok: raw as string };
}

function parseAggregate(raw: unknown, target: Pick<LookupTarget, 'tableMeta' | 'details'>, columns: string[]): Parsed<LookupOp> {
    if (!isObj(raw)) return { error: '`aggregate` is { op, field?, group_by? }.' };
    const fn = String(raw.op ?? raw.fn ?? '');
    if (!LOOKUP_AGG_FNS.includes(fn)) return { error: `aggregate.op is one of ${LOOKUP_AGG_FNS.join(', ')}.` };
    const folded = aggregateField(raw.field, fn, target, columns);
    if ('error' in folded) return folded;
    const field = folded.ok;
    if (!field && fn !== 'count') return { error: `${fn} needs a field.` };
    const groupBy = parseGroupBy(raw.group_by ?? raw.groupBy, target, columns);
    if ('error' in groupBy) return groupBy;
    return { ok: { kind: 'aggregate', fn, field, groupBy: groupBy.ok } };
}

/**
 * The op of a call, or null for a plain lookup. One op per call, and none with
 * `lookups` or `distinct`.
 */
export function parseOp(args: Obj, target: Pick<LookupTarget, 'tableMeta' | 'details'>, columns: string[], ctx: { batch: boolean; distinct: boolean }): Parsed<LookupOp | null> {
    const given = (['describe', 'find_values', 'aggregate'] as const).filter((k) => isGiven(args[k]));
    if (!given.length) return { ok: null };
    if (given.length > 1) return { error: `Ask one of ${given.join(', ')} per call.` };
    if (ctx.batch || ctx.distinct) return { error: `${given[0]} works on one query, not with lookups or distinct.` };
    if (given[0] === 'describe') return parseDescribe(args.describe, columns);
    if (given[0] === 'find_values') return parseFindValues(args.find_values, target, columns);
    return parseAggregate(args.aggregate, target, columns);
}
