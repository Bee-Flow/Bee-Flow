/**
 * A measure query compiled to one Postgres statement, under the viewer's access.
 *
 *   { kind: 'measures', measures: ['revenue', { measure: 'margin' }],
 *     by?: [{ path: 'customer.region' } | { field: 'status' } | { date: 'ordered_on', level: 'month' }],
 *     filters?: [{ field | path, op, value }], params?: { growth: 0.1 },
 *     sort?: [{ by: <measure key or column>, dir? }], limit? }
 *
 * THE SHAPE. One scan of the fact table, under its access predicate, in a CTE; then one GROUP BY;
 * then the calculations; then the order and the limit:
 *
 *   WITH "__f" AS (SELECT <by values> AS "__b0"…, <each measure's input> AS "__v0"…,
 *                         <each measure's own where> AS "__w0"…, <a rank for last/first> AS "__r0"…
 *                  FROM "<fact>" <path joins, each under its own table's predicate>
 *                  WHERE (<access predicate of the fact table>) AND (<the query's filters>))
 *   SELECT <columns>, <calculations> FROM (SELECT "__b0"…, CAST(SUM("__v0") FILTER (WHERE "__w0") AS double precision) AS "__m0"…
 *                                         FROM "__f" GROUP BY "__b0"…) AS "__q"
 *   ORDER BY … LIMIT ?
 *
 * THE ACCESS RULE. The predicate sits in the innermost scan of every table: the fact table's in
 * the CTE's WHERE, a related table's inside its derived table. Nothing is filtered afterwards, so
 * a total, a rank or a share is a number over the rows the viewer may read. A field hidden from
 * the role is refused as an unknown field wherever the query names it (columnRights.mts); a
 * measure hidden from the role (measureAccess.mts) is left out of what the query returns, and
 * refused as an unknown measure where the query sorts by it.
 *
 * Every value from the request is a bound parameter; every name is resolved against the model.
 * The compiler reads no schema: the statement runs in whatever schema the transaction sets (the
 * app's own, or its test twin's), so the tests of measures run the code production runs.
 */

import { createRequire } from 'node:module';
import type { SqlPart } from '../exprTree.mts';
import { measuresOf, isCalc, closureOf, type Measure } from './measureCalc.mts';
import { hiddenMeasureKeys } from './measureAccess.mts';
import { PathJoins, findTable, tableRefusal, tableIdentity, answersDate, type Model, type Table, type AccessFilter } from './measurePaths.mts';
import { MeasureQueryError, fail, guarded, allOf } from './measureFilters.mts';
import { measureLimit, limitWords } from './measureLimits.mts';
import { baseColumns, foldOver, calcSql, isObject } from './measureParts.mts';
import { needsPipeline, compileMeasurePipeline } from './measurePipeline.mts';
import { measureEntryKey } from './measureEntry.mts';
import { asOfField, pictureMeasure } from './measureTime.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../queryCompilerCore') as {
    CompileError: new (message: string) => Error;
    qi(name: string): string;
    clampLimit(limit: unknown, max?: number): number;
    ALIAS_RE: RegExp;
};
const access = nodeRequire('../accessFilter') as {
    canRead(table: Table, role: unknown): boolean;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): AccessFilter;
};
const { DATE_BUCKETS } = nodeRequire('../dataModel/vocabulary') as { DATE_BUCKETS: readonly string[] };
const { dateBucketSql } = nodeRequire('../dateBuckets') as { dateBucketSql(col: string, bucket: unknown, dialect: unknown): string | null };

const { qi } = core;

export { MeasureQueryError };

export type ByEntry = { path?: unknown; field?: unknown; date?: unknown; level?: unknown; as?: unknown };
export type MeasureQuery = {
    kind?: unknown; id?: unknown;
    measures?: unknown; by?: unknown; filters?: unknown; params?: unknown; sort?: unknown; limit?: unknown;
    range?: unknown; topN?: unknown;
};
export type Who = { role: unknown; viewer: unknown };

/**
 * A column of the answer: a group (`by`) or a measure, with the measure's format. A variant names
 * its measure; `show` says a value is a fraction (a share, a change as a fraction) and not in the
 * measure's own format.
 */
export type MeasureColumn = {
    key: string; kind: 'by' | 'measure'; name?: string; format?: unknown; level?: string; type?: 'date';
    measure?: string; show?: 'share' | 'changePct';
    /** The switch of a figure ({ measure, time }: timeVariants.mts). */
    time?: string;
};

export type CompiledMeasureQuery = {
    sql: string;
    params: unknown[];
    /** The columns of the answer, in order: the groups, then the measures the viewer may see. */
    columns: MeasureColumn[];
    /** The limit the statement reads one row past (a row more means the answer was cut). */
    limit: number;
    /** The keys of every table the statement reads (the fact table first). */
    tablesRead: string[];
    /** The measures asked for that the viewer may not see: left out of the answer. */
    omitted: string[];
    /** The measure definitions the answer rests on, for a cache key. */
    definitions: Measure[];
    /** True when the statement reads the app's calendar table (`_bf_calendar`). */
    calendar?: boolean;
};

const QUERY_KEYS = new Set(['kind', 'id', 'measures', 'by', 'filters', 'params', 'sort', 'limit', 'range', 'topN']);
const DEFAULT_LIMIT = 1000;

/** The measure keys a query asks for, in order, each once. */
function requestedKeys(query: MeasureQuery): string[] {
    const list = query.measures;
    const max = measureLimit('perQuery');
    if (!Array.isArray(list) || list.length === 0) fail('measures is a list of the measure keys to read');
    if ((list as unknown[]).length > max) fail(`a query reads ${limitWords('perQuery')} measures`);
    const out: string[] = [];
    for (const entry of list as unknown[]) {
        const key = measureEntryKey(entry);
        if (!key) fail('each entry of measures is a measure key or { measure: <key> }');
        if (isObject(entry) && Object.keys(entry).some((k) => k !== 'measure')) fail(`"${key}": only { measure } is read here`);
        if (!out.includes(key as string)) out.push(key as string);
    }
    return out;
}

const LEVEL_ORDER = ['hour', 'day', 'week', 'month', 'quarter', 'year'];

/** One by entry compiled: its alias and SQL; a date level finer than a measure's grain is refused. */
function byColumn(entry: unknown, joins: PathJoins, measures: Measure[]): { alias: string; sql: string; level?: string } {
    if (!isObject(entry)) return fail('each entry of by is { path } or { date, level }');
    const e = entry as ByEntry;
    if (e.date !== undefined) {
        if (typeof e.level !== 'string' || !DATE_BUCKETS.includes(e.level)) fail(`by { date } needs a level: one of ${DATE_BUCKETS.join(', ')}`);
        for (const m of measures) {
            if (typeof m.grain === 'string' && LEVEL_ORDER.indexOf(e.level as string) < LEVEL_ORDER.indexOf(m.grain)) {
                fail(`"${String(m.key)}" is kept per ${m.grain}; split it by ${m.grain} or a coarser level`);
            }
        }
        const col = guarded(() => joins.columnSql(String(e.date)));
        const alias = typeof e.as === 'string' ? e.as : `${String(e.date)}_${e.level}`;
        return { alias, sql: dateBucketSql(col, e.level, 'pg') as string, level: e.level as string };
    }
    const path = e.path ?? e.field;
    if (typeof path !== 'string' || !path) return fail('each entry of by is { path } or { date, level }');
    const sql = guarded(() => joins.groupSql(path));
    return { alias: typeof e.as === 'string' ? e.as : path.split('.').join('_'), sql };
}

/** ORDER BY over the answer's columns; a measure the viewer may not see is an unknown measure. */
function orderSql(sort: unknown, columns: MeasureColumn[], hidden: ReadonlySet<string>, byAliases: string[]): string {
    if (sort === undefined || sort === null) {
        return byAliases.length ? ` ORDER BY ${byAliases.map((a) => `${qi(a)} ASC NULLS LAST`).join(', ')}` : '';
    }
    const list = Array.isArray(sort) ? sort : [sort];
    if (list.length > measureLimit('sortColumns')) fail(`sort names ${limitWords('sortColumns')} columns`);
    const parts = list.map((s) => {
        if (!isObject(s) || typeof s.by !== 'string') return fail('each sort entry is { by: <measure key or column>, dir? }');
        if (hidden.has(s.by)) throw new MeasureQueryError(`unknown measure: ${s.by}`, 'unknown_measure');
        if (!columns.some((c) => c.key === s.by)) throw new MeasureQueryError(`unknown measure: ${s.by}`, 'unknown_measure');
        const dir = s.dir === 'desc' ? 'DESC' : 'ASC';
        return `${qi(s.by)} ${dir} NULLS LAST`;
    });
    return ` ORDER BY ${parts.join(', ')}`;
}

/** The fact table of the base measures: one table per query. */
function factTableOf(model: Model, bases: Measure[], who: Who): Table | null {
    // One table, whether a measure names it by id or by key.
    const refs = new Map<string, unknown>();
    for (const m of bases) refs.set(tableIdentity(model, m.table) ?? `?${String(m.table)}`, m.table);
    if (refs.size > 1) fail('these measures read different tables; ask them in separate queries');
    if (refs.size === 0) return null;
    const ref = [...refs.values()][0];
    const table = findTable(model, ref);
    if (!table) return fail(`a measure reads table ${String(ref)}, which is not in this app`);
    const refused = tableRefusal(table);
    if (refused) fail(refused);
    return access.canRead(table, who.role) ? table : null;
}

/** The top level of a request: an object of known keys, with params an object and by a short list. */
function checkQueryShape(query: MeasureQuery): void {
    if (!isObject(query)) fail('a measure query is an object');
    const extra = Object.keys(query).filter((k) => !QUERY_KEYS.has(k));
    if (extra.length) fail(`not part of a measure query: ${extra.join(', ')}`);
    if (query.params !== undefined && !isObject(query.params)) fail('params is an object { name: number }');
    if (query.by !== undefined && (!Array.isArray(query.by) || query.by.length > measureLimit('byEntries'))) fail(`by is a list of ${limitWords('byEntries')} entries`);
}

/** The by entries compiled; every alias names a column once and no measure. */
function byColumns(entries: unknown[], joins: PathJoins, bases: Measure[], byKey: Map<string, Measure>): { alias: string; sql: string; level?: string }[] {
    const by = entries.map((e) => byColumn(e, joins, bases));
    const aliases = by.map((b) => b.alias);
    for (const a of aliases) if (!core.ALIAS_RE.test(a)) fail(`"${a}" cannot name a column; give the by entry an "as"`);
    const clash = aliases.find((a, i) => aliases.indexOf(a) !== i || byKey.has(a));
    if (clash) fail(`the column "${clash}" is named twice; give the by entry an "as"`);
    return by;
}

/**
 * Compile `query` over `model` for the viewer in `who`. Throws MeasureQueryError (422) for a
 * query it refuses; `unknown_measure` for a measure that does not exist or that the viewer may
 * not see where the query orders by it.
 */
/** A changing value read as it was on the fact row's date (measureTime.mts), when the measures ask so. */
function readAsOf(joins: PathJoins, bases: readonly Measure[]): void {
    const asOf = asOfField(bases);
    if (asOf) joins.useHistory(guarded(() => joins.fieldSql(asOf)));
}

/**
 * Across a table in between a fact row comes back once per pair: it counts once per group
 * (measurePaths.mts). The scan marks the first copy of each fact row per group; the fold reads those.
 */
function acrossPairs(joins: PathJoins, factKey: string, bySql: string[], ranked: boolean): { part: SqlPart | null; from: string } {
    if (!joins.crossesBridge) return { part: null, from: qi('__f') };
    if (ranked) fail('a last or first value is not split across a table in between');
    return {
        part: { sql: `ROW_NUMBER() OVER (PARTITION BY ${[`${qi(factKey)}.${qi('id')}`, ...bySql].join(', ')}) AS ${qi('__dup')}`, params: [] },
        from: `(SELECT * FROM ${qi('__f')} WHERE ${qi('__dup')} = 1) AS ${qi('__f')}`,
    };
}

export function compileMeasureQuery(model: unknown, query: MeasureQuery, who: Who, opts: { today?: string } = {}): CompiledMeasureQuery {
    checkQueryShape(query);
    // Variants, a range, a top N, several facts or a calendar date split: measurePipeline.mts.
    if (needsPipeline(model, query)) return compileMeasurePipeline(model, query, who, opts);
    const all = measuresOf(model).map((m) => pictureMeasure(model as Model, m));
    const byKey = new Map(all.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const requested = requestedKeys(query);
    for (const key of requested) if (!byKey.has(key)) throw new MeasureQueryError(`unknown measure: ${key}`, 'unknown_measure');
    const hidden = hiddenMeasureKeys(model, who.role);
    const shown = requested.filter((k) => !hidden.has(k));
    const omitted = requested.filter((k) => hidden.has(k));
    const needed = closureOf(shown, all);
    const bases = needed.map((k) => byKey.get(k) as Measure).filter((m) => !isCalc(m));
    const given = isObject(query.params) ? query.params : {};
    const byEntries = Array.isArray(query.by) ? query.by as unknown[] : [];
    // A measure on a table the role reads no row of is hidden (measureAccess.mts), and so is a
    // calculation over it: with nothing to show there is no statement, and the answer is empty.
    const fact = factTableOf(model as Model, bases, who);
    if (!fact) return { sql: '', params: [], columns: [], limit: 0, tablesRead: [], omitted, definitions: [] };
    const factFilter = access.compileAccessFilter(fact, who.role, who.viewer, 'read', { dialect: 'pg' });
    const joins = guarded(() => new PathJoins(model as Model, fact, factFilter, who, measureLimit('pathHops')));
    const factTable = fact;
    readAsOf(joins, bases);

    const by = byColumns(byEntries, joins, bases, byKey);
    const aliases = by.map((b) => b.alias);

    const baseIndex = new Map(bases.map((m, i) => [m.key as string, i]));
    const cols = bases.map((m) => baseColumns(m, joins, by.map((b) => b.sql)));
    const filters = allOf(query.filters, joins, 'filters', 'filters');

    // The scan. Parameters in the order of their "?" in the text.
    const scanParts: SqlPart[] = [
        ...by.map((b, i) => ({ sql: `${b.sql} AS ${qi(`__b${i}`)}`, params: [] })),
        ...cols.flatMap((c, i) => [
            { sql: `${c.value.sql} AS ${qi(`__v${i}`)}`, params: c.value.params },
            { sql: `COALESCE((${c.where ? c.where.sql : 'TRUE'}), FALSE) AS ${qi(`__w${i}`)}`, params: c.where ? c.where.params : [] },
            ...(c.rank ? [{ sql: `${c.rank.sql} AS ${qi(`__r${i}`)}`, params: c.rank.params }] : []),
        ]),
    ];
    const pairs = acrossPairs(joins, String(factTable.key), by.map((b) => b.sql), cols.some((c) => c.rank));
    if (pairs.part) scanParts.push(pairs.part);
    const join = joins.joinSql();
    const where = `WHERE (${factFilter.where})${filters ? ` AND (${filters.sql})` : ''}`;
    const scan = `SELECT ${scanParts.map((p) => p.sql).join(', ')} FROM ${qi(String(factTable.key))}${join.sql ? ` ${join.sql}` : ''} ${where}`;
    const scanParams = [...scanParts.flatMap((p) => p.params), ...join.params, ...factFilter.params, ...(filters ? filters.params : [])];

    const groupCols = by.map((_, i) => qi(`__b${i}`));
    const dates = new Set(bases.filter((m) => answersDate(model as Model, m)).map((m) => String(m.key)));
    const folds = bases.map((m, i) => `${foldOver(m, qi(`__v${i}`), qi(`__w${i}`), qi(`__r${i}`), dates.has(String(m.key)))} AS ${qi(`__m${i}`)}`);
    const grouped = `SELECT ${[...groupCols, ...folds].join(', ')} FROM ${pairs.from}${groupCols.length ? ` GROUP BY ${groupCols.join(', ')}` : ''}`;

    const outParts: SqlPart[] = [
        ...by.map((b, i) => ({ sql: `${qi('__q')}.${qi(`__b${i}`)} AS ${qi(b.alias)}`, params: [] })),
        ...shown.map((key) => {
            const v = calcSql(key, { byKey, column: (k) => `${qi('__q')}.${qi(`__m${baseIndex.get(k)}`)}`, given, dates });
            return { sql: dates.has(key) ? `${v.sql} AS ${qi(key)}` : `CAST(${v.sql} AS double precision) AS ${qi(key)}`, params: v.params };
        }),
    ];
    const columns: MeasureColumn[] = [
        ...by.map((b) => ({ key: b.alias, kind: 'by' as const, ...(b.level ? { level: b.level } : {}) })),
        ...shown.map((key) => {
            const m = byKey.get(key) as Measure;
            return {
                key, kind: 'measure' as const, ...(typeof m.name === 'string' ? { name: m.name } : {}), ...(m.format !== undefined ? { format: m.format } : {}),
                ...(dates.has(key) ? { type: 'date' as const } : {}),
            };
        }),
    ];
    const order = orderSql(query.sort, columns, hidden, aliases);
    const limit = core.clampLimit(query.limit ?? DEFAULT_LIMIT);
    const select = outParts.map((p) => p.sql).join(', ');
    const sql = `WITH ${qi('__f')} AS (${scan}) SELECT ${select} FROM (${grouped}) AS ${qi('__q')}${order} LIMIT ?`;
    return {
        sql,
        params: [...scanParams, ...outParts.flatMap((p) => p.params), limit + 1],
        columns,
        limit,
        tablesRead: joins.tablesRead,
        omitted,
        definitions: needed.map((k) => byKey.get(k) as Measure),
    };
}
