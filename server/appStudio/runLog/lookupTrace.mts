/**
 * The lookup_table calls of an AI step in the run log (app_get_run): per call the table, a
 * compact form of what the model asked (search words, filters, sort, aggregate, distinct, limit)
 * and of what it got (returned rows, total and whether it was capped, groups, the error code, the
 * notes it read: empty-search word feedback, the partial-answer note, the case-free retry, the
 * nearest values) and how long it took. Rows never come along; text is cut short.
 *
 * aiTableLookup.mts calls traceLookup / traceLookupRefused inside the step's run-log frame
 * (runTrace.mts); outside a frame (a test, an app without the run log) they do nothing.
 */

import { currentStepTrace, pushTraceEvent } from './runTrace.mts';
import type { StepTrace } from './runTrace.mts';

type Obj = Record<string, unknown>;

const TEXT_MAX = 120;
const VALUE_MAX = 60;
const NOTE_MAX = 300;
const NOTES_MAX = 6;
const FILTERS_MAX = 6;
const BATCH_MAX = 8;
const NAMES_MAX = 12;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const cut = (v: unknown, n: number): string => {
    const s = typeof v === 'string' ? v : JSON.stringify(v) ?? '';
    return s.length > n ? `${s.slice(0, n)}…` : s;
};
const names = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, NAMES_MAX).map((x) => cut(x, VALUE_MAX)) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** One filter as a line: `brand eq "TORVEL"`. */
function filterText(f: unknown): string {
    if (!isObj(f)) return cut(f, VALUE_MAX);
    // JSON, so "16" (text) and 16 (a number) read apart.
    const value = f.value === undefined ? '' : ` ${cut(JSON.stringify(f.value) ?? '', VALUE_MAX)}`;
    return `${cut(f.field, VALUE_MAX)} ${cut(f.op, 20)}${value}`;
}

function filtersOf(v: unknown): string[] | null {
    if (!Array.isArray(v) || !v.length) return null;
    const out = v.slice(0, FILTERS_MAX).map(filterText);
    if (v.length > FILTERS_MAX) out.push(`+${v.length - FILTERS_MAX} more`);
    return out;
}

function aggregateText(a: unknown): string | null {
    if (!isObj(a)) return null;
    const by = Array.isArray(a.group_by) && a.group_by.length ? ` by ${names(a.group_by).join(', ')}` : '';
    return `${cut(a.op, 20)}(${a.field ? cut(a.field, VALUE_MAX) : '*'})${by}`;
}

function batchAsk(v: unknown): Obj | null {
    if (!Array.isArray(v) || !v.length) return null;
    const items = v.slice(0, BATCH_MAX).map((l) => {
        const o = isObj(l) ? l : {};
        const filters = filtersOf(o.filters);
        return { ...(o.search ? { search: cut(o.search, TEXT_MAX) } : {}), ...(filters ? { filters } : {}) };
    });
    return { lookups: items, ...(v.length > BATCH_MAX ? { lookupCount: v.length } : {}) };
}

const listOf = (v: unknown): string[] | null => (Array.isArray(v) && v.length ? names(v) : null);

/** The row part of a lookup: search, filters, order, columns, size. */
function rowAsk(a: Obj): Obj {
    const filters = filtersOf(a.filters);
    const searchFields = listOf(a.search_fields);
    const fields = listOf(a.fields);
    const sort = isObj(a.sort) ? `${cut(a.sort.field, VALUE_MAX)} ${a.sort.dir === 'asc' ? 'asc' : 'desc'}` : null;
    return {
        ...(a.search ? { search: cut(a.search, TEXT_MAX) } : {}),
        ...(searchFields ? { searchFields } : {}),
        ...(filters ? { filters } : {}),
        ...(a.match === 'any' ? { match: 'any' } : {}),
        ...(sort ? { sort } : {}),
        ...(fields ? { fields } : {}),
        ...(num(a.limit) !== null ? { limit: a.limit } : {}),
    };
}

/** The other questions a lookup can ask instead of rows: distinct, describe, find_values, aggregate. */
function opAsk(a: Obj): Obj {
    const fv = isObj(a.find_values) ? { terms: names(a.find_values.terms), ...(a.find_values.columns ? { columns: names(a.find_values.columns) } : {}) } : null;
    const describe = a.describe === true ? true : listOf(a.describe);
    const aggregate = aggregateText(a.aggregate);
    return {
        ...(a.distinct ? { distinct: cut(a.distinct, VALUE_MAX) } : {}),
        ...(describe ? { describe } : {}),
        ...(fv ? { findValues: fv } : {}),
        ...(aggregate ? { aggregate } : {}),
    };
}

/** What the model asked, in short. */
export function askOf(args: unknown): Obj {
    const a = isObj(args) ? args : {};
    return { ...rowAsk(a), ...batchAsk(a.lookups), ...opAsk(a) };
}

function batchGot(v: unknown): Obj[] | null {
    if (!Array.isArray(v)) return null;
    return v.slice(0, BATCH_MAX).filter(isObj).map((l) => ({
        i: l.i, ...(l.search ? { search: cut(l.search, TEXT_MAX) } : {}), returned: l.returned, total: l.total,
        ...(l.total_capped ? { totalCapped: true } : {}),
    }));
}

/** An op's answer in counts: groups, values found, columns described. A count is kept: it is a total, not a row. */
function opGot(o: Obj): Obj {
    if (isObj(o.aggregate)) {
        const g = o.aggregate;
        if (Array.isArray(g.groups)) return { groups: g.groups.length, ...(g.more ? { moreGroups: true } : {}) };
        return g.op === 'count' && num(g.value) !== null ? { count: g.value } : { aggregated: g.value !== null && g.value !== undefined };
    }
    if (isObj(o.find_values)) {
        const f = o.find_values;
        return { valuesFound: Array.isArray(f.values) ? f.values.length : 0, ...(f.no_match_in ? { noMatchIn: names(f.no_match_in) } : {}) };
    }
    if (isObj(o.describe)) return { described: Array.isArray(o.describe.columns) ? o.describe.columns.length : 0 };
    if (Array.isArray(o.values)) return { values: o.values.length, ...(o.more ? { moreValues: true } : {}) };
    return {};
}

function notesOf(v: unknown): string[] | null {
    if (!Array.isArray(v) || !v.length) return null;
    const out = v.slice(0, NOTES_MAX).map((n) => cut(n, NOTE_MAX));
    if (v.length > NOTES_MAX) out.push(`+${v.length - NOTES_MAX} more`);
    return out;
}

/** What the model got, in short: counts and notes, never rows. */
export function gotOf(output: unknown): Obj {
    const o = isObj(output) ? output : {};
    const notes = notesOf(o.notes);
    const lookups = batchGot(o.lookups);
    return {
        ...(o.error ? { error: cut(o.error, 200) } : {}),
        ...(typeof o.code === 'string' ? { code: o.code } : {}),
        ...(num(o.returned) !== null ? { returned: o.returned } : {}),
        ...(num(o.total) !== null ? { total: o.total } : {}),
        ...(o.total_capped ? { totalCapped: true } : {}),
        ...(o.has_more ? { hasMore: true } : {}),
        ...(lookups ? { lookups } : {}),
        ...opGot(o),
        ...(o.cut ? { droppedForSize: num(o.dropped) ?? true } : {}),
        ...(notes ? { notes } : {}),
    };
}

function budgetOf(trace: StepTrace, maxCalls: number): void {
    trace.maxLookupCalls = Number.isFinite(maxCalls) ? maxCalls : null;
}

/**
 * One lookup_table call of the current step. `counted`: the call took one of the step's calls
 * (false for a call refused before it, such as a table the step does not list).
 */
export function traceLookup(o: { table: string; args: unknown; output: unknown; ms: number; maxCalls: number; counted: boolean }): void {
    const trace = currentStepTrace();
    if (!trace) return;
    budgetOf(trace, o.maxCalls);
    const ms = Math.max(0, Math.round(o.ms));
    if (o.counted) { trace.lookupCalls += 1; trace.lookupMs += ms; }
    pushTraceEvent(trace, {
        type: 'lookup', ...(o.counted ? { call: trace.lookupCalls } : {}), table: cut(o.table, VALUE_MAX), ms,
        ask: askOf(o.args), got: gotOf(o.output),
    });
}

/** A call the step's budget refused (TABLE_LOOKUP_MAX_CALLS_PER_STEP). */
export function traceLookupRefused(maxCalls: number): void {
    const trace = currentStepTrace();
    if (!trace) return;
    budgetOf(trace, maxCalls);
    trace.lookupCapHit = true;
    trace.refusedLookups += 1;
    pushTraceEvent(trace, { type: 'lookup_refused', code: 'lookup_budget' });
}
