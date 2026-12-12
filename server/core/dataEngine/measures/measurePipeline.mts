/**
 * The measure compiler for the queries measureCompiler.mts does not answer itself: variants of a
 * measure (time comparisons, shares), a range, a top N, more than one fact table, and a split by
 * date on the app's calendar. Still one Postgres statement under the viewer's access predicates.
 *
 *   per fact i      "<p>f<i>"  the scan: the split keys, the day of the fact (`__d`), and per base
 *                              measure its input, its own where, its rank (last / first)
 *                   "<p>g<i>"  the folds: per group (no date axis) or per period of the calendar
 *                              and group (date axis: every period, also one without facts), one
 *                              fold per base measure and slot
 *   "<p>p"          the periods of the date axis: from `_bf_calendar` (a date split) or the range
 *   "<p>u", "<p>j"  the groups of every fact, joined on the keys they share
 *   "<p>r"          the entries: values, comparisons, shares
 *
 * A slot is a window of time around the period (date axis), or a set of the query's filters (a
 * share that ignores some of them; then the filters are flags in the scan, not its WHERE). A top N
 * answers the query twice: "__a" ranks, "__z" folds again with every group outside the top in
 * one row (topN.mts).
 *
 * Days are literals in the text (checked YYYY-MM-DD dates): the range, today in the app's zone.
 * Values from the query and the measures are bound `?` parameters, in the order of the text.
 * The query is read and checked into a plan first (measurePipelinePlan.mts); this file writes it.
 */

import { createRequire } from 'node:module';
import type { SqlPart } from '../exprTree.mts';
import { measuresOf, isCalc, closureOf, type Measure } from './measureCalc.mts';
import { hiddenMeasureKeys } from './measureAccess.mts';
import { PathJoins, type Model } from './measurePaths.mts';
import { MeasureQueryError, fail, guarded, allOf, clauseSql } from './measureFilters.mts';
import { measureLimit, limitWords } from './measureLimits.mts';
import { baseColumns, foldOver, calcSql, isAdditive, qi, isObject } from './measureParts.mts';
import { windowBounds, type Entry, type Window } from './measureVariants.mts';
import { pictureMeasure } from './measureTime.mts';
import { calendarOf, isDay, CALENDAR_LEVELS, FISCAL_LEVELS, levelKeyColumn, CALENDAR_TABLE, type Calendar, type DayRange } from './calendarTable.mts';
import { factsOf, isMultiFact, type Fact } from './multiFact.mts';
import { parseTopN, inTopSql, OTHERS_COLUMN } from './topN.mts';
import { measureEntryKey } from './measureEntry.mts';
import {
    readEntries, checkEntries, checkGrain, mapPaths, factClauses, shareKeep, slotKey, buildSlots, planOf,
    type By, type Plan, type Slot,
} from './measurePipelinePlan.mts';
import type { CompiledMeasureQuery, MeasureColumn, MeasureQuery, Who } from './measureCompiler.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../queryCompilerCore') as { clampLimit(limit: unknown, max?: number): number };
const access = nodeRequire('../accessFilter') as {
    canRead(table: unknown, role: unknown): boolean;
    compileAccessFilter(table: unknown, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): { where: string; params: unknown[] };
};
const { dateBucketSql } = nodeRequire('../dateBuckets') as { dateBucketSql(col: string, bucket: unknown, dialect: unknown): string | null };

const DEFAULT_LIMIT = 1000;

type Part = SqlPart;

// ── Pieces of SQL with their parameters, in the order of the text ─────────────

const raw = (sql: string): Part => ({ sql, params: [] });
function cat(...xs: (Part | string)[]): Part {
    return { sql: xs.map((x) => (typeof x === 'string' ? x : x.sql)).join(''), params: xs.flatMap((x) => (typeof x === 'string' ? [] : x.params)) };
}
function list(xs: Part[], sep = ', '): Part {
    return { sql: xs.map((x) => x.sql).join(sep), params: xs.flatMap((x) => x.params) };
}
function dateLit(day: string): string {
    if (!isDay(day)) fail(`"${day}" is no day (YYYY-MM-DD)`);
    return `DATE '${day}'`;
}

// ── Which queries come here ──────────────────────────────────────────────────

/** True when `query` needs this compiler: a variant, a range, a top N, several facts, or a calendar date split. */
export function needsPipeline(model: unknown, query: MeasureQuery): boolean {
    if (!isObject(query)) return false;
    if (query.range !== undefined || query.topN !== undefined) return true;
    const list = Array.isArray(query.measures) ? query.measures as unknown[] : [];
    if (list.some((e) => isObject(e) && Object.keys(e).some((k) => k !== 'measure'))) return true;
    const cal = calendarOf(model);
    const by = Array.isArray(query.by) ? query.by as unknown[] : [];
    const calendarLevel = (l: unknown): boolean => FISCAL_LEVELS.includes(l as string) || (!!cal && CALENDAR_LEVELS.includes(l as string));
    if (by.some((b) => isObject(b) && b.date !== undefined && calendarLevel(b.level))) return true;
    const all = measuresOf(model);
    const known = new Set(all.map((m) => m.key));
    const keys = list.map(measureEntryKey).filter((k): k is string => k !== null && known.has(k));
    const bases = closureOf(keys, all).map((k) => all.find((m) => m.key === k) as Measure).filter((m) => !isCalc(m));
    return isMultiFact(model as Model, bases);
}

// ── Slots as SQL ─────────────────────────────────────────────────────────────

function slotCond(plan: Plan, s: number): string {
    const keep = plan.slots[s].keep;
    if (!keep || !keep.length) return 'TRUE';
    return keep.map((k) => qi(`__x${k}`)).join(' AND ');
}

// ── The scan of one fact ─────────────────────────────────────────────────────

/** The name of a split's key column: the period of the date axis, else its own. */
const keyName = (plan: Plan, b: By, t: number): string => (b === plan.dateBy && plan.dateAxis ? '__k' : `__b${t}`);

function keyNames(plan: Plan, bucket: boolean): string[] {
    const out = plan.dateAxis ? ['__k'] : [];
    plan.bys.forEach((b, t) => { if (!(b === plan.dateBy && plan.dateAxis)) out.push(`__b${t}`); });
    return bucket ? [...out, '__o'] : out;
}

function bySql(plan: Plan, joins: PathJoins, fact: Fact, b: By): string {
    if (b.path) return guarded(() => joins.groupSql(plan.paths.get(b.path as string)?.get(fact.id) ?? (b.path as string)));
    const col = guarded(() => joins.columnSql(plan.dateFields.get(fact.id) as string));
    return dateBucketSql(col, b.level, 'pg') as string;
}

function keyColumns(plan: Plan, joins: PathJoins, fact: Fact, bucket: boolean): { cols: Part[]; partition: string[] } {
    const cols: Part[] = [];
    const partition: string[] = [];
    plan.bys.forEach((b, t) => {
        if (b === plan.dateBy && plan.dateAxis) return;
        const sql = bySql(plan, joins, fact, b);
        partition.push(sql);
        if (!bucket) { cols.push(raw(`${sql} AS ${qi(`__b${t}`)}`)); return; }
        cols.push(raw(`CASE WHEN ${inTopSql(sql)} THEN ${sql} END AS ${qi(`__b${t}`)}`), raw(`NOT ${inTopSql(sql)} AS "__o"`));
    });
    return { cols, partition };
}

/** The day of a fact on the date axis, the calendar join, and what a last / first value is kept per. */
function datePart(plan: Plan, joins: PathJoins, fact: Fact): { cols: Part[]; join: string; period: string | null } {
    if (!plan.dateAxis) return { cols: [], join: '', period: null };
    const col = guarded(() => joins.columnSql(plan.dateFields.get(fact.id) as string));
    const day = `(${col})::date`;
    if (plan.dateBy) {
        const join = ` LEFT JOIN ${qi(CALENDAR_TABLE)} AS "__cal" ON "__cal"."date" = ${day}`;
        return { cols: [raw(`${day} AS "__d"`)], join, period: `"__cal".${qi(levelKeyColumn(plan.dateBy.level as string) as string)}` };
    }
    const r = plan.range as DayRange;
    return { cols: [raw(`${day} AS "__d"`)], join: '', period: `(${day} BETWEEN ${dateLit(r.from)} AND ${dateLit(r.to)})` };
}

function measureColumns(plan: Plan, joins: PathJoins, fact: Fact, partition: string[]): Part[] {
    return fact.bases.flatMap((m) => {
        const b = plan.baseIndex.get(String(m.key)) as number;
        const c = baseColumns(m, joins, partition);
        return [
            cat(c.value, ` AS ${qi(`__v${b}`)}`),
            cat('COALESCE((', c.where ?? raw('TRUE'), `), FALSE) AS ${qi(`__w${b}`)}`),
            ...(c.rank ? [cat(c.rank, ` AS ${qi(`__r${b}`)}`)] : []),
        ];
    });
}

function scanCte(plan: Plan, px: string, i: number, bucket: boolean): Part {
    const fact = plan.facts[i];
    const filter = access.compileAccessFilter(fact.table, plan.who.role, plan.who.viewer, 'read', { dialect: 'pg' });
    const joins = guarded(() => new PathJoins(plan.model, fact.table, filter, plan.who, measureLimit('pathHops')));
    const keys = keyColumns(plan, joins, fact, bucket);
    const dated = datePart(plan, joins, fact);
    const measures = measureColumns(plan, joins, fact, [...keys.partition, ...(dated.period ? [dated.period] : [])]);
    const clauses = factClauses(plan, fact);
    const flags = plan.flags ? clauses.map((c, k) => cat('COALESCE((', clauseSql(c, joins), `), FALSE) AS ${qi(`__x${k}`)}`)) : [];
    const where = plan.flags ? null : allOf(clauses, joins, 'filters', 'filters');
    const join = joins.joinSql();
    // Variants and shares add up rows: across a table in between, or with a changing value as it was then, they are not asked here.
    if (joins.crossesBridge) fail('a split or filter across a table in between is answered without variants, ranges or shares');
    if (fact.bases.some((m) => m.asOf === 'then')) fail('a measure that reads a changing value as it was then is answered without variants, ranges or shares');
    for (const t of joins.tablesRead) if (!plan.tablesRead.includes(t)) plan.tablesRead.push(t);
    return cat(
        `${qi(`${px}f${i}`)} AS (SELECT `, list([...keys.cols, ...dated.cols, ...measures, ...flags]), ` FROM ${qi(String(fact.table.key))}`,
        join.sql ? cat(' ', { sql: join.sql, params: join.params }) : '', dated.join,
        ' WHERE (', { sql: filter.where, params: filter.params }, ')', where ? cat(' AND (', where, ')') : '', ')',
    );
}

// ── Periods and folds ────────────────────────────────────────────────────────

function periodsCte(plan: Plan, px: string): string {
    const today = dateLit(plan.today);
    const name = qi(`${px}p`);
    if (!plan.dateBy) {
        const r = plan.range as DayRange;
        return `${name} AS (SELECT CAST(NULL AS text) AS "__k", ${dateLit(r.from)} AS "__ps", ${dateLit(r.to)} AS "__pe", LEAST(${dateLit(r.to)}, ${today}) AS "__pa")`;
    }
    const key = qi(levelKeyColumn(plan.dateBy.level as string) as string);
    const days = plan.facts.map((_, i) => `SELECT "__d" FROM ${qi(`${px}f${i}`)}`).join(' UNION ALL ');
    const lo = plan.range ? dateLit(plan.range.from) : `(SELECT MIN("__d") FROM (${days}) AS "__ds")`;
    const hi = plan.range ? dateLit(plan.range.to) : `(SELECT MAX("__d") FROM (${days}) AS "__ds")`;
    // A range cuts its first and last period at its own days; without one, a period is whole.
    const cut = plan.range ? ` AND "__c"."date" BETWEEN ${lo} AND ${hi}` : '';
    const cal = qi(CALENDAR_TABLE);
    return `${name} AS (SELECT "__k", "__ps", "__pe", LEAST("__pe", ${today}) AS "__pa" FROM (SELECT "__c".${key} AS "__k", MIN("__c"."date") AS "__ps", MAX("__c"."date") AS "__pe" `
        + `FROM ${cal} AS "__c" WHERE "__c".${key} IN (SELECT ${key} FROM ${cal} WHERE "date" BETWEEN ${lo} AND ${hi})${cut} GROUP BY "__c".${key}) AS "__pp")`;
}

const foldName = (b: number, s: number): string => `__m${b}_${s}`;

function flatGroupCte(plan: Plan, px: string, i: number, bucket: boolean): string {
    const keys = keyNames(plan, bucket).map(qi);
    const folds = plan.facts[i].bases.flatMap((m) => {
        const b = plan.baseIndex.get(String(m.key)) as number;
        return plan.slots.map((_, s) => `${foldOver(m, qi(`__v${b}`), `${qi(`__w${b}`)} AND ${slotCond(plan, s)}`, qi(`__r${b}`), plan.dates.has(String(m.key)))} AS ${qi(foldName(b, s))}`);
    });
    const inSql = keys.length ? `COALESCE(bool_or(${slotCond(plan, 0)}), FALSE)` : 'TRUE';
    return `${qi(`${px}g${i}`)} AS (SELECT ${[...keys, ...folds, `${inSql} AS "__in"`].join(', ')} FROM ${qi(`${px}f${i}`)}${keys.length ? ` GROUP BY ${keys.join(', ')}` : ''})`;
}

const PERIOD = { ps: '"__p"."__ps"', pe: '"__p"."__pe"', pa: '"__p"."__pa"' };

function datedGroupCte(plan: Plan, px: string, i: number, bucket: boolean): string {
    const keys = keyNames(plan, bucket).filter((k) => k !== '__k').map(qi);
    const cal = plan.cal as Calendar;
    const bounds = plan.slots.map((s) => windowBounds(s.window as Window, PERIOD, plan.level, cal));
    const within = (lo: string | null, hi: string): string => (lo ? `"__s"."__d" BETWEEN ${lo} AND ${hi}` : `"__s"."__d" <= ${hi}`);
    const folds = plan.facts[i].bases.flatMap((m) => {
        const b = plan.baseIndex.get(String(m.key)) as number;
        return bounds.map((w, s) => `${foldOver(m, `"__s".${qi(`__v${b}`)}`, `"__s".${qi(`__w${b}`)} AND ${within(w.lo, w.hi)}`, `"__s".${qi(`__r${b}`)}`, plan.dates.has(String(m.key)))} AS ${qi(foldName(b, s))}`);
    });
    const lows = bounds.map((w) => w.lo);
    const span = lows.some((l) => l === null) ? within(null, PERIOD.pe) : within(lows.length === 1 ? lows[0] : `LEAST(${lows.join(', ')})`, PERIOD.pe);
    const scan = qi(`${px}f${i}`);
    const p = qi(`${px}p`);
    const groups = keys.length
        ? ` CROSS JOIN (SELECT DISTINCT ${keys.join(', ')} FROM ${scan} WHERE "__d" BETWEEN (SELECT MIN("__ps") FROM ${p}) AND (SELECT MAX("__pe") FROM ${p})) AS "__kk"`
        : '';
    const on = [...keys.map((k) => `"__s".${k} IS NOT DISTINCT FROM "__kk".${k}`), span].join(' AND ');
    const groupBy = ['"__p"."__k"', ...keys.map((k) => `"__kk".${k}`)];
    return `${qi(`${px}g${i}`)} AS (SELECT ${[...groupBy, ...folds, 'TRUE AS "__in"'].join(', ')} FROM ${p} AS "__p"${groups} LEFT JOIN ${scan} AS "__s" ON ${on} GROUP BY ${groupBy.join(', ')})`;
}

/** The groups of every fact on the keys they share; on the date axis an empty sum or count is 0. */
function joinCtes(plan: Plan, px: string, bucket: boolean): string[] {
    const keys = keyNames(plan, bucket);
    const g = (i: number): string => qi(`${px}g${i}`);
    const u = keys.length
        ? `${qi(`${px}u`)} AS (${plan.facts.map((_, i) => `SELECT ${keys.map(qi).join(', ')} FROM ${g(i)}`).join(' UNION ')})`
        : `${qi(`${px}u`)} AS (SELECT 1 AS "__one")`;
    const folds = plan.facts.flatMap((f, i) => f.bases.flatMap((m) => {
        const b = plan.baseIndex.get(String(m.key)) as number;
        return plan.slots.map((_, s) => {
            const col = `${g(i)}.${qi(foldName(b, s))}`;
            return `${plan.dateAxis && isAdditive(m) ? `COALESCE(${col}, 0)` : col} AS ${qi(foldName(b, s))}`;
        });
    }));
    const inSql = plan.facts.map((_, i) => `COALESCE(${g(i)}."__in", FALSE)`).join(' OR ');
    const on = (i: number): string => (keys.length ? keys.map((k) => `${g(i)}.${qi(k)} IS NOT DISTINCT FROM "__u".${qi(k)}`).join(' AND ') : 'TRUE');
    const joins = plan.facts.map((_, i) => `LEFT JOIN ${g(i)} ON ${on(i)}`).join(' ');
    return [u, `${qi(`${px}j`)} AS (SELECT ${[...keys.map((k) => `"__u".${qi(k)}`), ...folds, `(${inSql}) AS "__in"`].join(', ')} FROM ${qi(`${px}u`)} AS "__u" ${joins})`];
}

// ── The entries ──────────────────────────────────────────────────────────────

function valueOf(plan: Plan, key: string, s: number): Part {
    const column = (k: string): string => `"__q".${qi(foldName(plan.baseIndex.get(k) as number, s))}`;
    return calcSql(key, { byKey: plan.byKey, column, given: plan.given, dates: plan.dates });
}

const slotOf = (plan: Plan, s: Slot): number => plan.slotIndex.get(slotKey(s)) as number;

function timeValue(plan: Plan, e: Entry): Part {
    const cur = valueOf(plan, e.key, slotOf(plan, { window: e.current, keep: null }));
    if (!e.compareWith) return cur;
    const then = valueOf(plan, e.key, slotOf(plan, { window: e.compareWith, keep: null }));
    if (e.as === 'value') return then;
    if (e.as === 'change') return cat('(', cur, ' - ', then, ')');
    return cat('((', cur, ' - ', then, ') / NULLIF(ABS(', then, '), 0))');
}

function entryPart(plan: Plan, e: Entry): Part {
    let value = plan.dateAxis ? timeValue(plan, e) : valueOf(plan, e.key, 0);
    if (e.share) {
        const whole = plan.dateAxis ? value : valueOf(plan, e.key, slotOf(plan, { window: null, keep: shareKeep(plan, e) }));
        const parent = e.share.of === 'parent' ? plan.bys.slice(0, -1).map((b) => qi(keyName(plan, b, plan.bys.indexOf(b)))) : [];
        const over = parent.length ? `PARTITION BY ${parent.map((k) => `"__q".${k}`).join(', ')}` : '';
        value = cat('(', value, ' / NULLIF(SUM(', whole, `) OVER (${over}), 0))`);
    }
    const asDate = plan.dates.has(e.key) && !e.share && !e.compareWith;
    return asDate ? cat(value, ` AS ${qi(e.alias)}`) : cat('CAST(', value, ` AS double precision) AS ${qi(e.alias)}`);
}

function resultCte(plan: Plan, px: string, bucket: boolean): Part {
    const keys = keyNames(plan, bucket).map((k) => raw(`"__q".${qi(k)}`));
    return cat(`${qi(`${px}r`)} AS (SELECT `, list([...keys, ...plan.entries.map((e) => entryPart(plan, e)), raw('"__q"."__in"')]), ` FROM ${qi(`${px}j`)} AS "__q")`);
}

/** One answer of the query, as WITH entries named with `px`. */
function pass(plan: Plan, px: string, bucket: boolean): Part[] {
    const scans = plan.facts.map((_, i) => scanCte(plan, px, i, bucket));
    const periods = plan.dateAxis ? [raw(periodsCte(plan, px))] : [];
    const groups = plan.facts.map((_, i) => raw(plan.dateAxis ? datedGroupCte(plan, px, i, bucket) : flatGroupCte(plan, px, i, bucket)));
    return [...scans, ...periods, ...groups, ...joinCtes(plan, px, bucket).map(raw), resultCte(plan, px, bucket)];
}

// ── The answer ───────────────────────────────────────────────────────────────

function columnsOf(plan: Plan): MeasureColumn[] {
    const bys: MeasureColumn[] = plan.bys.map((b) => ({ key: b.alias, kind: 'by', ...(b.level ? { level: b.level } : {}) }));
    const entries = plan.entries.map((e): MeasureColumn => {
        const m = plan.byKey.get(e.key) as Measure;
        const keepsFormat = !e.share && e.as !== 'changePct';
        return {
            key: e.alias, kind: 'measure', measure: e.key,
            ...(typeof m.name === 'string' ? { name: m.name } : {}),
            ...(keepsFormat && m.format !== undefined ? { format: m.format } : {}),
            ...(!keepsFormat ? { show: e.share ? 'share' : 'changePct' } : {}),
            ...(plan.dates.has(e.key) && !e.share && !e.compareWith ? { type: 'date' as const } : {}),
            ...(e.time ? { time: e.time } : {}),
        };
    });
    return [...bys, ...entries, ...(plan.topN?.others ? [{ key: OTHERS_COLUMN, kind: 'by' as const }] : [])];
}

function orderOf(plan: Plan, sort: unknown, columns: MeasureColumn[], hidden: ReadonlySet<string>): string {
    const others = plan.topN?.others ? [`${qi(OTHERS_COLUMN)} ASC`] : [];
    if (sort === undefined || sort === null) {
        const parts = [...others, ...plan.bys.map((b) => `${qi(b.alias)} ASC NULLS LAST`)];
        return parts.length ? ` ORDER BY ${parts.join(', ')}` : '';
    }
    const list = Array.isArray(sort) ? sort : [sort];
    if (list.length > measureLimit('sortColumns')) fail(`sort names ${limitWords('sortColumns')} columns`);
    const parts = list.map((s) => {
        if (!isObject(s) || typeof s.by !== 'string') return fail('each sort entry is { by: <measure key or column>, dir? }');
        if (hidden.has(s.by) || !columns.some((c) => c.key === s.by)) throw new MeasureQueryError(`unknown measure: ${s.by}`, 'unknown_measure');
        return `${qi(s.by)} ${s.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`;
    });
    return ` ORDER BY ${[...others, ...parts].join(', ')}`;
}

function finalSelect(plan: Plan, px: string, extraWhere: string, order: string): string {
    const cols = [
        ...plan.bys.map((b, t) => `${qi(keyName(plan, b, t))} AS ${qi(b.alias)}`),
        ...plan.entries.map((e) => qi(e.alias)),
        ...(plan.topN?.others ? [`"__o" AS ${qi(OTHERS_COLUMN)}`] : []),
    ];
    return `SELECT ${cols.join(', ')} FROM ${qi(`${px}r`)} WHERE "__in"${extraWhere}${order} LIMIT ?`;
}

/** The WITH entries and the final SELECT: one pass, or two for a top N. */
function statement(plan: Plan, order: string): Part {
    const top = plan.topN;
    if (!top) return cat('WITH ', list(pass(plan, '__s', false)), ' ', finalSelect(plan, '__s', '', order));
    const ranked = pass(plan, '__a', false);
    const rank = raw(`"__top" AS (SELECT "__b0" AS "__k" FROM "__ar" WHERE "__in" ORDER BY ${qi(top.by)} DESC NULLS LAST, "__b0" ASC NULLS LAST LIMIT ${top.n})`);
    if (!top.others) return cat('WITH ', list([...ranked, rank]), ' ', finalSelect(plan, '__a', ` AND ${inTopSql('"__b0"')}`, order));
    return cat('WITH ', list([...ranked, rank, ...pass(plan, '__z', true)]), ' ', finalSelect(plan, '__z', '', order));
}

function emptyAnswer(omitted: string[]): CompiledMeasureQuery {
    return { sql: '', params: [], columns: [], limit: 0, tablesRead: [], omitted, definitions: [], calendar: false };
}

/**
 * Compile a measure query that needsPipeline() sends here. Throws MeasureQueryError (422) for a
 * query it refuses, with a sentence that says what to ask instead. `today` (YYYY-MM-DD) is the
 * day in the app's zone; it defaults to now in the calendar's zone.
 */
export function compileMeasurePipeline(model: unknown, query: MeasureQuery, who: Who, opts: { today?: string } = {}): CompiledMeasureQuery {
    const all = measuresOf(model).map((m) => pictureMeasure(model as Model, m));
    const byKey = new Map(all.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const hidden = hiddenMeasureKeys(model, who.role);
    const { shown, omitted } = readEntries(query, byKey, hidden);
    const needed = closureOf([...new Set(shown.map((e) => e.key))], all);
    const facts = needed.length ? factsOf(model as Model, needed.map((k) => byKey.get(k) as Measure).filter((m) => !isCalc(m))) : [];
    // A measure on a table the role reads no row of is hidden (measureAccess.mts): nothing to show.
    if (!shown.length || !facts.length || facts.some((f) => !access.canRead(f.table, who.role))) return emptyAnswer(omitted);
    const plan = planOf(model as Model, query, who, { byKey, shown, facts, today: opts.today });
    checkGrain(plan, facts.flatMap((f) => f.bases));
    checkEntries(plan);
    mapPaths(plan);
    buildSlots(plan);
    plan.topN = parseTopN(query.topN, { byCount: plan.bys.length, dateSplit: !!plan.dateBy, columns: plan.entries.map((e) => e.alias), hidden });
    const columns = columnsOf(plan);
    const limit = core.clampLimit(query.limit ?? DEFAULT_LIMIT);
    const body = statement(plan, orderOf(plan, query.sort, columns, hidden));
    return {
        sql: body.sql, params: [...body.params, limit + 1], columns, limit,
        tablesRead: plan.tablesRead, omitted, definitions: needed.map((k) => byKey.get(k) as Measure),
        calendar: plan.dateAxis && !!plan.dateBy,
    };
}
