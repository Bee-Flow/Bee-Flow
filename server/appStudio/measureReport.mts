/**
 * The two reads a report screen needs besides its numbers, both under the viewer's access:
 *
 *   runMeasureValues  the values a dimension filter lists: the groups of one path as one measure
 *                     reads them, so a value is listed only when the viewer may read a row that
 *                     carries it, and a path the viewer may not read is refused like any split.
 *   runMeasureRows    "Rows behind this number": the rows of the measure's table that one number
 *                     counted, under the same access predicate as any read of that table, with the
 *                     columns the viewer's role may see and nothing else.
 *
 * Neither takes SQL from the request. A path, a measure and a field are resolved against the data
 * model and quoted; a value is a bound parameter; a period is turned into days here.
 */

import { createRequire } from 'node:module';

import { MeasureQueryError } from '../core/dataEngine/measures/measureCompiler.mts';
import { measureLimit } from '../core/dataEngine/measures/measureLimits.mts';
import { hiddenMeasureKeys } from '../core/dataEngine/measures/measureAccess.mts';
import { measuresOf, closureOf, isCalc, SEMI_ADDITIVE_FNS, type Measure } from '../core/dataEngine/measures/measureCalc.mts';
import { PathJoins, findTable, tableIdentity, tableRefusal, type Model, type Table, type Field } from '../core/dataEngine/measures/measurePaths.mts';
import { clauseSql, allOf, guarded } from '../core/dataEngine/measures/measureFilters.mts';
import { applyContext, periodDays, PERIOD_LEVELS, dayAfter } from '../core/dataEngine/measures/measureContext.mts';
import { calendarOf, isDay, relativeRange, RELATIVE_RANGES, todayIn } from '../core/dataEngine/measures/calendarTable.mts';
import { isObject } from '../core/dataEngine/measures/measureParts.mts';
import { runMeasureRead, realDeps, type MeasureReadCtx, type MeasureReadDeps } from './measureRead.mts';
import type { SqlPart } from '../core/dataEngine/exprTree.mts';

const nodeRequire = createRequire(import.meta.url);
const core = nodeRequire('../core/dataEngine/queryCompilerCore') as { qi(name: string): string };
const access = nodeRequire('../core/dataEngine/accessFilter') as {
    canRead(table: Table, role: unknown): boolean;
    compileAccessFilter(table: Table, role: unknown, viewer: unknown, action: string, opts?: { dialect?: string }): { where: string; params: unknown[]; columns?: unknown };
};

const { qi } = core;
const fail = (message: string): never => { throw new MeasureQueryError(message); };
const unknownMeasure = (key: string): never => { throw new MeasureQueryError(`unknown measure: ${key}`, 'unknown_measure'); };

type Opts = { deps?: MeasureReadDeps };

// ── Values of a dimension filter ─────────────────────────────────────────────

export type ValuesAnswer = { values: unknown[]; truncated: boolean; asOf: string };

/**
 * The values of `path` (as the measure `measure` reads its table): sorted, each once, empty ones
 * left out, at most STUDIO_REPORT_MAX_FILTER_VALUES. `search` keeps the values that contain it.
 * `context` (the other filters of the screen) narrows the list the way Power-style slicers do.
 */
export async function runMeasureValues(ctx: MeasureReadCtx, read: Record<string, unknown>, opts: Opts = {}): Promise<ValuesAnswer> {
    if (typeof read.measure !== 'string' || !read.measure) fail('a list of values names the measure whose table it reads');
    if (typeof read.path !== 'string' || !read.path) fail('a list of values names a field or a path');
    const cap = measureLimit('filterValues');
    // Narrow the dimension before LIMIT so the viewer can find a value past the first page.
    const search = typeof read.search === 'string' ? read.search.trim() : '';
    const answer = await runMeasureRead(ctx, {
        kind: 'measures', measures: [read.measure], by: [{ path: read.path, as: 'value' }], sort: [{ by: 'value' }],
        ...(search ? { filters: [{ path: read.path, op: 'contains', value: search }] } : {}),
        limit: cap === Infinity ? 1_000_000_000 : cap, ...(read.context !== undefined ? { context: read.context } : {}),
    }, { deps: opts.deps });
    const seen = new Set<unknown>();
    const values = answer.rows.map((r) => r.value).filter((v) => {
        if (v === null || v === undefined || v === '' || seen.has(v)) return false;
        seen.add(v);
        return true;
    });
    return { values, truncated: answer.truncated, asOf: answer.asOf };
}

// ── Rows behind a number ─────────────────────────────────────────────────────

export type RowColumn = { key: string; type: 'number' | 'date' | 'bool' | 'text'; label: string; withTime?: true };
export type RowsAnswer = { columns: RowColumn[]; rows: Record<string, unknown>[]; total: number; truncated: boolean; asOf: string; contextSkipped: string[]; offset?: number; timeZone?: string };

const emptyRows = (asOf: string): RowsAnswer => ({ columns: [], rows: [], total: 0, truncated: false, asOf, contextSkipped: [] });

/** The measure the request asks about, with the base measures it rests on, all on one table. */
function basesOf(model: Model, key: string, role: unknown): Measure[] {
    const all = measuresOf(model);
    const byKey = new Map(all.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    if (!byKey.has(key) || hiddenMeasureKeys(model, role).has(key)) return unknownMeasure(key);
    const bases = closureOf([key], all).map((k) => byKey.get(k) as Measure).filter((m) => !isCalc(m));
    const tables = new Set(bases.map((m) => tableIdentity(model, m.table)));
    if (tables.size !== 1) fail(`"${key}" counts rows of several tables; there is no one list of rows behind it`);
    const last = bases.find((m) => isObject(m.agg) && SEMI_ADDITIVE_FNS.includes(String(m.agg.fn)));
    if (last) fail(`"${String(last.key)}" is a last or first value; it counts one row per group, so no list of rows stands behind it`);
    return bases;
}

/** The days a `range` stands for ({ from, to } both included), or null for none. */
function rangeDays(range: unknown, model: unknown, today: string): { from: string; to: string } | null {
    if (range === undefined || range === null) return null;
    const cal = calendarOf(model);
    if (typeof range === 'string') {
        const r = relativeRange(range, today, cal?.fiscalYearStartMonth ?? 1, cal?.weekStart ?? 'monday');
        return r ? { from: r.from, to: r.to } : fail(`range is one of ${RELATIVE_RANGES.join(', ')}, or { from, to } as YYYY-MM-DD`);
    }
    if (isObject(range) && isDay(range.from) && isDay(range.to)) return { from: range.from as string, to: range.to as string };
    return fail(`range is one of ${RELATIVE_RANGES.join(', ')}, or { from, to } as YYYY-MM-DD`);
}

type Clause = { path: string; op: string; value?: unknown };

/** The path a `by` entry splits by. */
const byPath = (entry: Record<string, unknown>): string => (typeof entry.path === 'string' ? entry.path : typeof entry.field === 'string' ? entry.field : typeof entry.date === 'string' ? entry.date : '');
/** The column a `by` entry fills in the answer (the server's naming, measureColumnNames.mts). */
const byAlias = (entry: Record<string, unknown>, path: string): string => (typeof entry.as === 'string' ? entry.as : entry.date !== undefined ? `${path}_${String(entry.level)}` : path.split('.').join('_'));

/** The clauses that pick one value of a date split: the days of the period it names. */
function periodClauses(path: string, entry: Record<string, unknown>, value: unknown): Clause[] {
    if (!PERIOD_LEVELS.includes(String(entry.level))) fail(`the rows of a ${String(entry.level)} are not listed; open them from a day, month, quarter or year`);
    const days = periodDays(entry.level, value);
    if (!days) return fail(`a period of level ${String(entry.level)} cannot be read from ${JSON.stringify(value)}`);
    return [{ path, op: 'gte', value: days.from }, { path, op: 'lt', value: days.before }];
}

/** The clauses that pick the group one number stands for: the `by` entries of the query with the values of `at`. */
function groupClauses(by: unknown, at: unknown): Clause[] {
    const values = isObject(at) ? at : {};
    return (Array.isArray(by) ? by as unknown[] : []).flatMap((entry): Clause[] => {
        const path = isObject(entry) ? byPath(entry) : '';
        if (!isObject(entry) || !path) return fail('each entry of by is { path } or { date, level }');
        const alias = byAlias(entry, path);
        if (!Object.hasOwn(values, alias)) fail(`the group "${alias}" has no value to list the rows of`);
        const value = values[alias];
        if (entry.date !== undefined) return periodClauses(path, entry, value);
        return value === null || value === undefined ? [{ path, op: 'isNull' }] : [{ path, op: 'eq', value }];
    });
}

const typeOf = (field: Field): RowColumn['type'] => {
    if (field.type === 'number' || field.type === 'autonumber') return 'number';
    if (field.type === 'date' || field.type === 'datetime') return 'date';
    if (field.type === 'bool') return 'bool';
    return 'text';
};

type Shown = RowColumn & { sql: string };

const nameOfField = (field: Field, key: string): string => (typeof (field as { name?: unknown }).name === 'string' && (field as { name: string }).name ? (field as { name: string }).name : key);

/** One column of the fact table: a relation as the name of the related row (none when it has no name to show). */
function columnOf(model: Model, joins: PathJoins, field: Field): Shown | null {
    const key = typeof field.key === 'string' ? field.key : '';
    if (!key) return null;
    const label = nameOfField(field, key);
    if (field.type !== 'relation') return { key, label, type: typeOf(field), ...(field.type === 'datetime' ? { withTime: true } : {}), sql: guarded(() => joins.fieldSql(key)) };
    const target = findTable(model, field.relation?.table);
    const name = target && (Array.isArray(target.fields) ? target.fields : []).find((f) => f.key === 'name' || f.type === 'text');
    return name ? { key, label, type: 'text', sql: guarded(() => joins.columnSql(`${key}.${String(name.key)}`)) } : null;
}

/** The columns of the fact table this viewer may read; a field the compiler refuses to read is not listed. */
function shownColumns(model: Model, joins: PathJoins): Shown[] {
    const out: Shown[] = [];
    for (const field of Array.isArray(joins.factTable.fields) ? joins.factTable.fields : []) {
        try {
            const column = columnOf(model, joins, field);
            if (column) out.push(column);
        } catch (err) {
            if (!(err instanceof MeasureQueryError)) throw err;
        }
    }
    return out;
}

/** The statement that lists the rows, and the columns it answers. */
function rowsStatement(model: Model, fact: Table, who: { role: unknown; viewer: unknown }, bases: Measure[], pick: { clauses: unknown[]; offset: number; limit: number }): { sql: string; params: unknown[]; columns: RowColumn[]; limit: number } {
    const { clauses, offset, limit } = pick;
    const factFilter = access.compileAccessFilter(fact, who.role, who.viewer, 'read', { dialect: 'pg' });
    const joins = guarded(() => new PathJoins(model, fact, factFilter, who, measureLimit('pathHops')));
    const shown = shownColumns(model, joins);
    if (shown.length === 0) fail('no field of this table can be shown to you');
    const where: SqlPart[] = clauses.map((c) => clauseSql(c, joins));
    // A calculation counts the rows of any of its measures: a row counts when one of their own conditions holds.
    const own = bases.map((m) => allOf(m.where, joins, 'whereClauses', `the where of "${String(m.key)}"`));
    const ownWhere: SqlPart | null = own.every((p) => p !== null)
        ? { sql: own.map((p) => `(${(p as SqlPart).sql})`).join(' OR '), params: own.flatMap((p) => (p as SqlPart).params) }
        : null;
    const parts: SqlPart[] = [{ sql: factFilter.where, params: factFilter.params }, ...where, ...(ownWhere ? [ownWhere] : [])];
    const join = joins.joinSql();
    // A row across a table in between would come back once per pair.
    if (joins.crossesBridge) fail('the rows are not listed across a table in between; filter by a column of this table or a linked one');
    const dateField = dateFieldOf(bases);
    const order = dateField ? `${guarded(() => joins.columnSql(dateField))} DESC NULLS LAST, ` : '';
    const select = [...shown.map((c, i) => `${c.sql} AS ${qi(`c${i}`)}`), 'COUNT(*) OVER () AS "__total"'].join(', ');
    const sql = `SELECT ${select} FROM ${qi(String(fact.key))}${join.sql ? ` ${join.sql}` : ''} WHERE ${parts.map((p) => `(${p.sql})`).join(' AND ')} ORDER BY ${order}${qi(String(fact.key))}.${qi('id')} ASC LIMIT ? OFFSET ?`;
    return {
        sql, params: [...join.params, ...parts.flatMap((p) => p.params), limit + 1, offset],
        columns: shown.map((c) => ({ key: c.key, type: c.type, label: c.label, ...(c.withTime ? { withTime: true as const } : {}) })), limit,
    };
}

/** The date field a measure's period is read on. */
const dateFieldOf = (bases: Measure[]): string | undefined => bases.map((m) => (typeof m.dateField === 'string' ? m.dateField : '')).find(Boolean);

/** Every condition that picks the rows: the query's filters, the screen's filters, the group and the period of the number. */
function rowClauses(ctx: MeasureReadCtx, read: Record<string, unknown>, bases: Measure[], who: { role: unknown; viewer: unknown }, when: { zone: string | null; today: string }): { clauses: unknown[]; skipped: string[] } {
    const measure = String(read.measure);
    const model = ctx.model as Model;
    const own = Array.isArray(read.filters) ? read.filters as unknown[] : [];
    if (own.length > measureLimit('filters')) fail('too many filters');
    const { query, skipped } = applyContext(model, { measures: [measure], filters: own, ...(read.context !== undefined ? { context: read.context } : {}) }, who, when);
    const clauses: unknown[] = [...(Array.isArray(query.filters) ? query.filters as unknown[] : []), ...groupClauses(read.by, read.at)];
    const range = rangeDays(read.range, model, when.today);
    if (range) {
        const dateField = dateFieldOf(bases);
        if (!dateField) fail(`"${measure}" has no date field, so the period of this number cannot be applied to its rows`);
        clauses.push({ path: dateField, op: 'gte', value: range.from }, { path: dateField, op: 'lt', value: dayAfter(range.to) });
    }
    return { clauses, skipped };
}

/** Request a smaller page for interactive use without changing the configured ceiling or export defaults. */
function pageLimit(size: unknown): number {
    const cap = Math.min(2_000_000_000, measureLimit('drillRows'));
    if (size === undefined) return cap;
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) return fail('pageSize must be a positive whole number of rows');
    return Math.min(cap, size);
}

/**
 * Where a page of rows starts: `offset` rows in (0 for the first page). A page holds at most
 * STUDIO_REPORT_DRILL_MAX_ROWS rows (measureLimits.mts; 0 there is every row on one page).
 */
function pageOffset(offset: unknown): number {
    if (offset === undefined || offset === null) return 0;
    if (!Number.isInteger(offset) || (offset as number) < 0 || (offset as number) > 2_000_000_000) return fail('offset is a whole number of rows to skip, 0 or more');
    return offset as number;
}

/**
 * The rows one number counted. The request is the query of the visual (`measure`, `by`, `filters`,
 * `context`, `range`) and, for a number inside a group, the group's values `at` by column name. `offset` asks for a
 * later page: `truncated` says another page follows, `total` counts every row.
 */
export async function runMeasureRows(ctx: MeasureReadCtx, read: Record<string, unknown>, opts: Opts = {}): Promise<RowsAnswer> {
    const deps = opts.deps ?? realDeps();
    await deps.assertEngine(ctx.app);
    const measure = typeof read.measure === 'string' ? read.measure : '';
    if (!measure) fail('a list of rows names the measure it counts');
    const model = ctx.model as Model;
    const who = { role: ctx.role ?? null, viewer: ctx.viewer ?? {} };
    const asOf = deps.now().toISOString();
    const bases = basesOf(model, measure, who.role);
    const fact = findTable(model, bases[0].table);
    if (!fact) return fail(`measure "${measure}" reads a table that is not in this app`);
    const refused = tableRefusal(fact);
    if (refused) fail(refused);
    if (!access.canRead(fact, who.role)) return emptyRows(asOf);
    const zone = await deps.timeZone(ctx.app);
    const { clauses, skipped } = rowClauses(ctx, read, bases, who, { zone, today: todayIn(zone ?? calendarOf(model)?.timeZone, deps.now()) });
    const offset = pageOffset(read.offset);
    const statement = rowsStatement(model, fact, who, bases, { clauses, offset, limit: pageLimit(read.pageSize) });
    const { rows } = await deps.query(ctx.ownerScope, ctx.app.id, statement.sql, statement.params, { kind: 'measure' });
    return rowsAnswer(statement, rows as Record<string, unknown>[], { offset, asOf, skipped, zone });
}

/** One page of rows as the read answers it: the columns by key, `truncated` when another page follows. */
function rowsAnswer(statement: { columns: RowColumn[]; limit: number }, rows: Record<string, unknown>[], page: { offset: number; asOf: string; skipped: string[]; zone: string | null }): RowsAnswer {
    const truncated = rows.length > statement.limit;
    const kept = truncated ? rows.slice(0, statement.limit) : rows;
    return {
        columns: statement.columns,
        rows: kept.map((r) => Object.fromEntries(statement.columns.map((c, i) => [c.key, r[`c${i}`] ?? null]))),
        total: kept.length ? Number(kept[0].__total) || page.offset + kept.length : 0, truncated, asOf: page.asOf, contextSkipped: page.skipped,
        ...(page.offset ? { offset: page.offset } : {}),
        ...(page.zone ? { timeZone: page.zone } : {}),
    };
}

/** One batch read of a report screen: the values of a dimension filter, or the rows behind a number. */
export function runReportRead(ctx: MeasureReadCtx, read: Record<string, unknown>): Promise<ValuesAnswer | RowsAnswer> {
    return read.kind === 'measureRows' ? runMeasureRows(ctx, read) : runMeasureValues(ctx, read);
}
