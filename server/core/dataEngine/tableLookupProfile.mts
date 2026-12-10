/**
 * Table lookup (./tableLookup.mts): the PROFILE of a table's columns, what a model
 * reads before it filters: per column how many rows hold a value (fill), how many
 * different values there are, the lowest and highest of a number or a date, and the
 * most common values with their counts, all of them (`complete`) when there are few.
 *
 * computeProfile reads the table through the query compiler under the access filter
 * it is given, a few aggregates per query. On a big table that is a full read per
 * group of columns, so the app keeps one profile per table read as its owner
 * (appStudio/tableProfiles.mts) and recomputes it when the data changed; a reader
 * who may not see every row gets one computed for them, only on a small table.
 */

import { createRequire } from 'node:module';
import { DISTINCT_TOP, columnField, isObj } from './tableLookupShape.mts';
import type { LookupTarget, ProfileColumn, Row, TableProfile } from './tableLookupShape.mts';
import { isNumericColumn } from './tableLookupOps.mts';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

type Compiled = { sql: string; params: unknown[] };
type QueryCompiler = {
    compileAggregate(t: unknown, o: Record<string, unknown>, a: unknown): Compiled;
    MAX_AGGREGATES: number;
};
const qc = (): QueryCompiler => nodeRequire('./queryCompiler') as QueryCompiler;

export type ProfileTarget = Pick<LookupTarget, 'tableMeta' | 'accessFilter' | 'dialect' | 'query'>;

/** Most common values a profile keeps of a column with many. */
const TOP_VALUES = 10;
/** Kinds of column a profile reads. */
type Kind = 'range' | 'values' | 'count';

const RANGE_TYPES = new Set(['date', 'datetime']);
const VALUE_TYPES = new Set(['text', 'select', 'bool']);

/** The rows a reader without a cached profile may have one computed over: TABLE_LOOKUP_PROFILE_LIVE_ROWS (0 = no limit). */
export function profileLiveRows(): number {
    const n = envInt('TABLE_LOOKUP_PROFILE_LIVE_ROWS', 50_000, { min: 0 });
    return n === 0 ? Number.POSITIVE_INFINITY : n;
}

function rowsOf(res: unknown): Row[] {
    if (Array.isArray(res)) return res as Row[];
    if (isObj(res) && Array.isArray(res.rows)) return res.rows as Row[];
    return [];
}

function kindOf(target: ProfileTarget, key: string): Kind {
    const f = columnField(target, key);
    if (!f) return 'count';
    if (isNumericColumn(f) || RANGE_TYPES.has(String(f.type))) return 'range';
    if (VALUE_TYPES.has(String(f.type))) return 'values';
    if (f.type === 'computed') return 'values';
    return 'count';
}

function aggregatesOf(key: string, kind: Kind, i: number): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = [{ fn: 'count', field: key, as: `f${i}` }];
    if (kind !== 'count') out.push({ fn: 'countDistinct', field: key, as: `d${i}` });
    if (kind === 'range') out.push({ fn: 'min', field: key, as: `lo${i}` }, { fn: 'max', field: key, as: `hi${i}` });
    return out;
}

const num = (v: unknown): number => Math.max(0, Math.floor(Number(v)) || 0);

/** The fill, distinct count and range of every column, a few columns per query. */
async function columnStats(target: ProfileTarget, keys: string[], total: number): Promise<Record<string, ProfileColumn>> {
    const out: Record<string, ProfileColumn> = {};
    const per = Math.max(1, Math.floor(qc().MAX_AGGREGATES / 4));
    for (let s = 0; s < keys.length; s += per) {
        const chunk = keys.slice(s, s + per);
        const aggregates = chunk.flatMap((key, j) => aggregatesOf(key, kindOf(target, key), j));
        const c = qc().compileAggregate(target.tableMeta, { aggregates, dialect: target.dialect }, target.accessFilter);
        const row = rowsOf(await target.query(c.sql, c.params))[0] || {};
        chunk.forEach((key, j) => {
            const filled = num(row[`f${j}`]);
            const col: ProfileColumn = { filled, fill: total > 0 ? Math.round((filled / total) * 1000) / 1000 : 0 };
            if (row[`d${j}`] !== undefined) col.distinct = num(row[`d${j}`]);
            if (row[`lo${j}`] !== undefined && row[`lo${j}`] !== null) { col.min = row[`lo${j}`]; col.max = row[`hi${j}`]; }
            out[key] = col;
        });
    }
    return out;
}

/** The most common values of a column, all of them when there are at most DISTINCT_TOP. */
async function topValues(target: ProfileTarget, key: string, col: ProfileColumn): Promise<void> {
    const distinct = col.distinct ?? 0;
    // Nearly every value different (a code, a name): its most common values say nothing.
    if (distinct === 0 || (distinct > DISTINCT_TOP && distinct * 2 > col.filled)) return;
    const complete = distinct <= DISTINCT_TOP;
    const c = qc().compileAggregate(target.tableMeta, {
        groupBy: [{ field: key, as: 'value' }], aggregates: [{ fn: 'count', as: 'n' }],
        filters: [{ field: key, op: 'isNotNull' }], sort: { field: 'n', dir: 'desc' },
        limit: complete ? DISTINCT_TOP : TOP_VALUES, dialect: target.dialect,
    }, target.accessFilter);
    col.top = rowsOf(await target.query(c.sql, c.params)).map((r) => ({ value: r.value, count: num(r.n) }));
    col.complete = complete;
}

/**
 * The profile of `columns` (plain columns of the table; `<prefix>.<field>` names are
 * left out) under the target's access filter. Throws what the reads throw (a
 * timeout included): the caller decides what a missing profile means.
 */
export async function computeProfile(target: ProfileTarget, columns: string[], now: () => Date = () => new Date()): Promise<TableProfile> {
    const keys = columns.filter((k) => typeof k === 'string' && !k.includes('.'));
    const totalSql = qc().compileAggregate(target.tableMeta, { aggregates: [{ fn: 'count', as: 'n' }], dialect: target.dialect }, target.accessFilter);
    const rows = num(rowsOf(await target.query(totalSql.sql, totalSql.params))[0]?.n);
    const stats = rows > 0 ? await columnStats(target, keys, rows) : Object.fromEntries(keys.map((k) => [k, { filled: 0, fill: 0 }]));
    for (const key of keys) {
        if (rows > 0 && kindOf(target, key) === 'values') await topValues(target, key, stats[key]);
    }
    return { rows, computedAt: now().toISOString(), columns: stats };
}

/**
 * A profile computed on the spot under the target's access filter, when the reader
 * sees at most TABLE_LOOKUP_PROFILE_LIVE_ROWS rows (one capped count says so); else
 * none, with a note the model can act on.
 */
export async function liveProfile(target: ProfileTarget, columns: string[]): Promise<{ profile: TableProfile | null; note?: string }> {
    const limit = profileLiveRows();
    if (!Number.isFinite(limit)) return { profile: await computeProfile(target, columns) };
    const count = (nodeRequire('./queryCompiler') as { compileRecordCount(t: unknown, o: Record<string, unknown>, a: unknown): Compiled })
        .compileRecordCount(target.tableMeta, { cap: limit + 1, dialect: target.dialect }, target.accessFilter);
    const n = num(rowsOf(await target.query(count.sql, count.params))[0]?.total);
    if (n > limit) return { profile: null, note: `The table is too large to profile on the spot (over ${limit} rows): use distinct or find_values with a filter.` };
    return { profile: await computeProfile(target, columns) };
}

/** A profile with only the columns a reader may use (a cached one holds every column). */
export function profileFor(profile: TableProfile | null | undefined, columns: string[]): TableProfile | null {
    if (!profile || !isObj(profile.columns)) return null;
    const allowed = new Set(columns);
    const kept: Record<string, ProfileColumn> = {};
    for (const [k, v] of Object.entries(profile.columns)) if (allowed.has(k)) kept[k] = v;
    return { rows: num(profile.rows), computedAt: String(profile.computedAt || ''), columns: kept };
}
