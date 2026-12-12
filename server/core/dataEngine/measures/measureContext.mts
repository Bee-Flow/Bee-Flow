/**
 * The report context of a measure query: the filters a screen holds (its filter bar, the clicks on
 * its charts, a drill) that every visual of the screen follows when it can.
 *
 *   context: [{ name?, path, op, value }                     one filter, as a measure filter
 *             { name?, path, op: 'between', from?, to? }     days, both ends included
 *             { name?, path, relative: 'last30Days' }        a relative range, read on the app's today
 *             { name?, date: <path>, level, value }          the period a chart bar or point stands for
 *            ]
 *
 * A context entry is data, never SQL: it becomes ordinary filter clauses (field and op from a
 * closed list, the value bound and coerced to its column), compiled over the query's joins under
 * the viewer's access like any filter. An entry the query's measures cannot follow (the path is
 * not reached from every table they read, the field is hidden from the viewer's role, the value
 * does not fit the column) is left out and its name is reported in `skipped`: the visual says that
 * it is not filtered by it, and nothing about why leaves the server.
 *
 * Every entry is tried alone, with the query's own measures, by the same compiler that will compile
 * the query: reach, column rights and types are decided in one place.
 */

import { compileMeasureQuery, MeasureQueryError, type MeasureQuery, type Who } from './measureCompiler.mts';
import { measureEntryKey } from './measureEntry.mts';
import { measureLimit, limitWords } from './measureLimits.mts';
import { calendarOf, isDay, relativeRange, RELATIVE_RANGES, todayIn } from './calendarTable.mts';
import { isObject } from './measureParts.mts';
import { FILTER_OPS } from './measureFilters.mts';

type Clause = { path: string; op: string; value?: unknown };

const fail = (message: string): never => { throw new MeasureQueryError(message); };

const two = (n: number): string => String(n).padStart(2, '0');
const dayOf = (y: number, m: number, d: number): string => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return `${String(t.getUTCFullYear()).padStart(4, '0')}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`;
};

/** The day after a day (YYYY-MM-DD). */
export const dayAfter = (day: string): string => dayOf(Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10)) + 1);

/** The levels a period value can be turned back into days: its text is the group key of that level. */
export const PERIOD_LEVELS: readonly string[] = Object.freeze(['year', 'quarter', 'month', 'day']);

type Days = { from: string; before: string };
const SHORT_YEAR = /^\d{4}$/;
const QUARTER = /^(\d{4})-Q([1-4])$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Each level of a period: its group key turned into the days it covers (null when the text is no such key). */
const DAYS_OF: Readonly<Record<string, (value: string) => Days | null>> = Object.freeze({
    year: (v) => (SHORT_YEAR.test(v) ? { from: dayOf(Number(v), 1, 1), before: dayOf(Number(v) + 1, 1, 1) } : null),
    quarter: (v) => {
        const m = QUARTER.exec(v);
        return m ? { from: dayOf(Number(m[1]), Number(m[2]) * 3 - 2, 1), before: dayOf(Number(m[1]), Number(m[2]) * 3 + 1, 1) } : null;
    },
    month: (v) => {
        const m = MONTH.exec(v);
        return m ? { from: dayOf(Number(m[1]), Number(m[2]), 1), before: dayOf(Number(m[1]), Number(m[2]) + 1, 1) } : null;
    },
    day: (v) => (isDay(v) ? { from: v, before: dayAfter(v) } : null),
});

/**
 * The days a period stands for, from the text of a group key of its level: `2026`, `2026-Q1`,
 * `2026-03`, `2026-03-14`. `from` is the first day, `before` the first day after it.
 */
export function periodDays(level: unknown, value: unknown): Days | null {
    if (typeof value !== 'string' || typeof level !== 'string' || !Object.hasOwn(DAYS_OF, level)) return null;
    return DAYS_OF[level](value);
}

const gte = (path: string, value: unknown): Clause => ({ path, op: 'gte', value });
const lt = (path: string, value: unknown): Clause => ({ path, op: 'lt', value });
const given = (v: unknown): boolean => v !== undefined && v !== null && v !== '';

/** The period a bar stands for, as the two clauses that bound it. */
function periodClauses(path: string, entry: Record<string, unknown>): Clause[] {
    const days = periodDays(entry.level, entry.value);
    if (!days) return fail(`a period of level ${String(entry.level)} cannot be read from ${JSON.stringify(entry.value)}`);
    return [gte(path, days.from), lt(path, days.before)];
}

/** A relative range ("last 30 days") read on the app's today, as the clauses that bound it. */
function relativeClauses(path: string, name: string, today: string, model: unknown): Clause[] {
    const cal = calendarOf(model);
    const range = relativeRange(name, today, cal?.fiscalYearStartMonth ?? 1, cal?.weekStart ?? 'monday');
    if (!range) return fail(`a relative range is one of ${RELATIVE_RANGES.join(', ')}`);
    return [gte(path, range.from), lt(path, dayAfter(range.to))];
}

/** A range of days, either end left open, both ends included. */
function betweenClauses(path: string, entry: Record<string, unknown>): Clause[] {
    const out: Clause[] = [];
    if (given(entry.from)) {
        if (!isDay(entry.from)) fail('a range of days starts on a day such as 2026-01-31');
        out.push(gte(path, entry.from));
    }
    if (given(entry.to)) {
        if (!isDay(entry.to)) fail('a range of days ends on a day such as 2026-01-31');
        out.push(lt(path, dayAfter(entry.to as string)));
    }
    return out;
}

/** An entry of the context as the filter clauses it stands for (a period or a range is two). */
function clausesOf(entry: Record<string, unknown>, today: string, model: unknown): Clause[] {
    const path = typeof entry.path === 'string' ? entry.path : typeof entry.date === 'string' ? entry.date : '';
    if (!path) return fail('a filter of the screen names a field');
    if (entry.date !== undefined) return periodClauses(path, entry);
    if (typeof entry.relative === 'string') return relativeClauses(path, entry.relative, today, model);
    if (entry.op === 'between') return betweenClauses(path, entry);
    if (typeof entry.op !== 'string' || !FILTER_OPS.has(entry.op)) return fail(`unknown filter op: ${String(entry.op)}`);
    return [{ path, op: entry.op, ...(entry.value !== undefined ? { value: entry.value } : {}) }];
}

/** The plain keys of the query's measure entries (a variant or a share adds a way to read them, not a reach). */
function plainKeys(query: MeasureQuery): string[] {
    const list = Array.isArray(query.measures) ? query.measures as unknown[] : [];
    return list.map(measureEntryKey).filter((k): k is string => !!k);
}

export type ContextResult = { query: MeasureQuery; skipped: string[] };

/** The name a skipped entry is reported by: its own, else the field it names. */
const nameOf = (entry: Record<string, unknown>): string => (typeof entry.name === 'string' && entry.name ? entry.name : String(entry.path ?? entry.date ?? ''));

/**
 * The clauses of one entry when the query's measures can follow it, else null. Tried with the
 * query's own measures: reach, hidden fields and value types are the compiler's call.
 */
function followable(entry: Record<string, unknown>, keys: string[], model: unknown, who: Who, today: string): Clause[] | null {
    try {
        const clauses = clausesOf(entry, today, model);
        if (keys.length) compileMeasureQuery(model, { measures: keys, filters: clauses }, who);
        return clauses;
    } catch (err) {
        if (err instanceof MeasureQueryError) return null;
        throw err;
    }
}

/**
 * The query without its `context`, the entries it can follow added to its `filters`; `skipped` names
 * the entries it cannot follow. A query without a context comes back as it is.
 */
export function applyContext(model: unknown, query: MeasureQuery, who: Who, opts: { zone?: string | null; today?: string } = {}): ContextResult {
    const { context: raw, ...rest } = query as MeasureQuery & { context?: unknown };
    if (raw === undefined || raw === null) return { query: rest, skipped: [] };
    if (!Array.isArray(raw)) return fail('context is a list of filters');
    if (raw.length > measureLimit('contextEntries')) fail(`a screen's context holds ${limitWords('contextEntries')} filters`);
    const keys = plainKeys(rest);
    const today = opts.today ?? todayIn(opts.zone ?? calendarOf(model)?.timeZone);
    const kept: Clause[] = [];
    const skipped: string[] = [];
    for (const entry of raw as unknown[]) {
        if (!isObject(entry)) return fail('each filter of the context is an object');
        const clauses = followable(entry, keys, model, who, today);
        if (clauses) kept.push(...clauses);
        else if (!skipped.includes(nameOf(entry))) skipped.push(nameOf(entry));
    }
    const own = Array.isArray(rest.filters) ? rest.filters as unknown[] : [];
    return { query: kept.length ? { ...rest, filters: [...own, ...kept] } : rest, skipped };
}
