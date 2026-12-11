/**
 * The plan of a measure query that measurePipeline.mts compiles: the query read and checked (its
 * entries, splits, range and filters), every path as each fact table reads it, and the slots the
 * folds are taken over (windows of time on the date axis, or sets of the query's filters for a
 * share that ignores some of them). No SQL is written here; a query this file refuses gets a
 * sentence that says what to ask instead (MeasureQueryError, 422).
 */

import { createRequire } from 'node:module';
import { isCalc, closureOf, SEMI_ADDITIVE_FNS, type Measure } from './measureCalc.mts';
import { answersDate, type Model } from './measurePaths.mts';
import { MeasureQueryError, fail } from './measureFilters.mts';
import { measureLimit, limitWords } from './measureLimits.mts';
import { isAdditive, aggFn, isObject } from './measureParts.mts';
import { parseEntry, isTimeVariant, windowsOf, windowKey, type Entry, type Window } from './measureVariants.mts';
import {
    calendarOf, todayIn, isDay, relativeRange, RELATIVE_RANGES, CALENDAR_LEVELS, FISCAL_LEVELS, LEVEL_RANK,
    type Calendar, type DayRange,
} from './calendarTable.mts';
import { pathPerFact, dateFieldFor, type Fact } from './multiFact.mts';
import { OTHERS_COLUMN, type TopN } from './topN.mts';
import type { MeasureQuery, Who } from './measureCompiler.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../queryCompilerCore') as { ALIAS_RE: RegExp };
const { DATE_BUCKETS } = nodeRequire('../dataModel/vocabulary') as { DATE_BUCKETS: readonly string[] };

const NEEDS_CALENDAR = 'reads the app\'s calendar; give the app one first (app_set_calendar, or Calendar under Models)';

export type By = { alias: string; path: string | null; date: string | null; level: string | null };
/** A window of time (date axis), or the indices of the query's filters that hold (null: all, in the WHERE). */
export type Slot = { window: Window | null; keep: number[] | null };

export type Plan = {
    model: Model; who: Who; byKey: Map<string, Measure>; given: Record<string, unknown>; dates: Set<string>;
    entries: Entry[]; facts: Fact[]; bys: By[]; dateBy: By | null; cal: Calendar | null; today: string;
    range: DayRange | null; dateAxis: boolean; level: string | null; clauses: unknown[]; flags: boolean;
    slots: Slot[]; slotIndex: Map<string, number>; paths: Map<string, Map<string, string>>; dateFields: Map<string, string>;
    baseIndex: Map<string, number>; topN: TopN | null; tablesRead: string[];
};

// ── Reading the query ────────────────────────────────────────────────────────

function parseRange(rawRange: unknown, today: string, cal: Calendar | null): DayRange | null {
    if (rawRange === undefined || rawRange === null) return null;
    if (!cal) return fail(`a range ${NEEDS_CALENDAR}`);
    if (typeof rawRange === 'string') {
        const r = relativeRange(rawRange, today, cal.fiscalYearStartMonth, cal.weekStart);
        return r ?? fail(`range is one of ${RELATIVE_RANGES.join(', ')}, or { from, to } as YYYY-MM-DD`);
    }
    if (!isObject(rawRange) || Object.keys(rawRange).some((k) => k !== 'from' && k !== 'to') || !isDay(rawRange.from) || !isDay(rawRange.to)) {
        return fail(`range is one of ${RELATIVE_RANGES.join(', ')}, or { from, to } as YYYY-MM-DD`);
    }
    if ((rawRange.from as string) > (rawRange.to as string)) fail('range.from comes after range.to');
    return { from: rawRange.from as string, to: rawRange.to as string, level: null };
}

function parseBy(entry: unknown, cal: Calendar | null): By {
    if (!isObject(entry)) return fail('each entry of by is { path } or { date, level }');
    if (entry.date !== undefined) {
        if (typeof entry.date !== 'string' || !entry.date) fail('by { date } names a date field');
        const levels = cal ? CALENDAR_LEVELS : DATE_BUCKETS;
        if (FISCAL_LEVELS.includes(entry.level as string) && !cal) fail(`a fiscal level ${NEEDS_CALENDAR}`);
        if (!levels.includes(entry.level as string)) fail(`by { date } needs a level: one of ${levels.join(', ')}`);
        const alias = typeof entry.as === 'string' ? entry.as : `${String(entry.date)}_${String(entry.level)}`;
        return { alias, path: null, date: entry.date as string, level: entry.level as string };
    }
    const path = entry.path ?? entry.field;
    if (typeof path !== 'string' || !path) return fail('each entry of by is { path } or { date, level }');
    return { alias: typeof entry.as === 'string' ? entry.as : path.split('.').join('_'), path, date: null, level: null };
}

function parseBys(raw: unknown, cal: Calendar | null, entryAliases: string[]): By[] {
    const bys = (Array.isArray(raw) ? raw : []).map((b) => parseBy(b, cal));
    const aliases = bys.map((b) => b.alias);
    for (const a of aliases) if (!core.ALIAS_RE.test(a)) fail(`"${a}" cannot name a column; give the by entry an "as"`);
    const clash = aliases.find((a, i) => aliases.indexOf(a) !== i || entryAliases.includes(a) || a === OTHERS_COLUMN);
    if (clash) fail(`the column "${clash}" is named twice; give the entry an "as"`);
    if (bys.filter((b) => b.date).length > 1) fail('this query splits by one date at most');
    return bys;
}

/** The entries the viewer may see, and the keys of the plain ones left out. */
export function readEntries(query: MeasureQuery, byKey: Map<string, Measure>, hidden: ReadonlySet<string>): { shown: Entry[]; omitted: string[] } {
    const list = query.measures;
    if (!Array.isArray(list) || list.length === 0) fail('measures is a list of the measure keys to read');
    if ((list as unknown[]).length > measureLimit('perQuery')) fail(`a query reads ${limitWords('perQuery')} measures`);
    const shown: Entry[] = [];
    const omitted: string[] = [];
    for (const e of (list as unknown[]).map(parseEntry)) {
        if (!byKey.has(e.key)) throw new MeasureQueryError(`unknown measure: ${e.key}`, 'unknown_measure');
        if (!hidden.has(e.key)) { shown.push(e); continue; }
        // A variant of a measure the viewer may not see is a measure that does not exist.
        if (!e.plain) throw new MeasureQueryError(`unknown measure: ${e.key}`, 'unknown_measure');
        if (!omitted.includes(e.key)) omitted.push(e.key);
    }
    const aliases = shown.map((e) => e.alias);
    const twice = aliases.find((a, i) => aliases.indexOf(a) !== i);
    if (twice) fail(`the column "${twice}" is named twice; give one entry an "as"`);
    return { shown, omitted };
}

/** The base measures an entry rests on. */
function basesOf(plan: Plan, key: string): Measure[] {
    return closureOf([key], [...plan.byKey.values()]).map((k) => plan.byKey.get(k) as Measure).filter((m) => !isCalc(m));
}

/** The variants and shares this query may not ask for, refused with a sentence. */
export function checkEntries(plan: Plan): void {
    for (const e of plan.entries) {
        const bases = basesOf(plan, e.key);
        if (isTimeVariant(e)) {
            if (!plan.cal) fail(`"${e.alias}": a time variant ${NEEDS_CALENDAR}`);
            if (!plan.dateAxis) fail(`"${e.alias}": a time variant compares periods; split the query by a date or give it a range`);
            const odd = bases.find((m) => SEMI_ADDITIVE_FNS.includes(aggFn(m)) || plan.dates.has(String(m.key)));
            if (odd) fail(`"${e.alias}": "${String(odd.key)}" is a last, first or date value; it has no year-to-date or comparison`);
        }
        if (e.share) checkShare(plan, e, bases);
    }
}

function checkShare(plan: Plan, e: Entry, bases: Measure[]): void {
    const share = e.share as NonNullable<Entry['share']>;
    const odd = bases.find((m) => !isAdditive(m) && !SEMI_ADDITIVE_FNS.includes(aggFn(m)));
    if (odd) fail(`"${e.alias}": a share adds up rows, and "${String(odd.key)}" is no sum or count`);
    if (plan.dateAxis && (share.of === 'all' || share.ignore.length)) {
        fail(`"${e.alias}": in a query over dates a share is of the total or of the parent row; "all" and ignore need a query without a date split or range`);
    }
    if (share.of === 'parent' && plan.bys.length < 2) fail(`"${e.alias}": a share of the parent needs two splits or more`);
}

/** A measure kept per month (its grain) is not split by day or week. */
export function checkGrain(plan: Plan, bases: Measure[]): void {
    const level = plan.dateBy?.level;
    if (!level) return;
    for (const m of bases) {
        if (typeof m.grain === 'string' && (LEVEL_RANK[level] ?? 0) < (LEVEL_RANK[m.grain] ?? 0)) {
            fail(`"${String(m.key)}" is kept per ${m.grain}; split it by ${m.grain} or a coarser level`);
        }
    }
}

// ── Paths on every fact ──────────────────────────────────────────────────────

const clausePath = (c: unknown): string => (isObject(c) && typeof (c.path ?? c.field) === 'string' ? String(c.path ?? c.field) : '');

function tryPath(plan: Plan, path: string): boolean {
    try { pathPerFact(plan.model, plan.facts, path, measureLimit('pathHops'), { what: 'split', reachable: [], dated: false }); return true; } catch { return false; }
}

/** Every by path and filter path as each fact reads it; one a fact cannot reach is refused. */
export function mapPaths(plan: Plan): void {
    const paths = [...plan.bys.filter((b) => b.path).map((b) => b.path as string), ...plan.clauses.map(clausePath).filter(Boolean)];
    const reachable = plan.bys.filter((b) => b.path && tryPath(plan, b.path)).map((b) => b.path as string);
    const dated = plan.facts.every((f) => { try { dateFieldFor(plan.model, f, null); return true; } catch { return false; } });
    for (const path of paths) {
        if (plan.paths.has(path)) continue;
        const what = plan.bys.some((b) => b.path === path) ? 'split' : 'filter';
        plan.paths.set(path, pathPerFact(plan.model, plan.facts, path, measureLimit('pathHops'), { what, reachable, dated }));
    }
    const byDate = plan.dateBy?.date ?? null;
    if (plan.dateAxis || byDate) for (const f of plan.facts) plan.dateFields.set(f.id, dateFieldFor(plan.model, f, byDate));
}

/** The query's filters with their paths as `fact` reads them. */
export function factClauses(plan: Plan, fact: Fact): unknown[] {
    return plan.clauses.map((c) => {
        const path = clausePath(c);
        const own = plan.paths.get(path)?.get(fact.id) ?? path;
        return isObject(c) ? { ...c, field: undefined, path: own } : c;
    });
}

// ── Slots: windows of time, or sets of filters ───────────────────────────────

/** The filters that hold for the whole of a share (flags mode), or null outside flags mode. */
export const shareKeep = (plan: Plan, e: Entry): number[] | null => {
    if (!plan.flags) return null;
    const all = plan.clauses.map((_, k) => k);
    if (!e.share) return all;
    if (e.share.of === 'all') return [];
    const ignore = e.share.ignore;
    return all.filter((k) => !ignore.some((p) => clausePath(plan.clauses[k]) === p || clausePath(plan.clauses[k]).startsWith(`${p}.`)));
};
export const slotKey = (s: Slot): string => (s.window ? windowKey(s.window) : s.keep === null ? 'where' : s.keep.join(','));

/** The slots of the plan, each once: the windows of the entries (date axis), else the filters of each share. */
export function buildSlots(plan: Plan): void {
    const main: Slot = { window: null, keep: plan.flags ? plan.clauses.map((_, k) => k) : null };
    const slots: Slot[] = plan.dateAxis
        ? windowsOf(plan.entries).map((window) => ({ window, keep: null }))
        : [main, ...plan.entries.filter((e) => e.share).map((e) => ({ window: null, keep: shareKeep(plan, e) }))];
    for (const s of slots) if (!plan.slotIndex.has(slotKey(s))) { plan.slotIndex.set(slotKey(s), plan.slots.length); plan.slots.push(s); }
}

// ── The plan ─────────────────────────────────────────────────────────────────

function filtersOf(query: MeasureQuery): unknown[] {
    const clauses = query.filters ?? [];
    if (!Array.isArray(clauses) || clauses.length > measureLimit('filters')) fail(`filters is a list of ${limitWords('filters')} filters`);
    return clauses as unknown[];
}

export function planOf(model: Model, query: MeasureQuery, who: Who, ctx: { byKey: Map<string, Measure>; shown: Entry[]; facts: Fact[]; today: string | undefined }): Plan {
    const cal = calendarOf(model);
    const today = ctx.today ?? todayIn(cal?.timeZone);
    const bys = parseBys(query.by, cal, ctx.shown.map((e) => e.alias));
    const dateBy = bys.find((b) => b.date) ?? null;
    const range = parseRange(query.range, today, cal);
    const dateAxis = !!cal && (!!dateBy || !!range);
    const clauses = filtersOf(query);
    const bases = ctx.facts.flatMap((f) => f.bases);
    return {
        model, who, byKey: ctx.byKey, given: isObject(query.params) ? query.params : {},
        dates: new Set(bases.filter((m) => answersDate(model, m)).map((m) => String(m.key))),
        entries: ctx.shown, facts: ctx.facts, bys, dateBy, cal, today, range, dateAxis,
        level: dateAxis ? (dateBy?.level ?? range?.level ?? null) : null,
        clauses,
        flags: !dateAxis && ctx.shown.some((e) => e.share && (e.share.of === 'all' || e.share.ignore.length > 0)),
        slots: [], slotIndex: new Map(), paths: new Map(), dateFields: new Map(),
        baseIndex: new Map(bases.map((m, i) => [String(m.key), i])), topN: null, tablesRead: [],
    };
}
