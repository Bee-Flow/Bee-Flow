/**
 * Storage per month. A model table of things that happened (it has a date, it is no table of things
 * and no picture in time) that holds at least STUDIO_WH_PARTITION_MIN_ROWS rows (default 5,000,000;
 * 0: never) is a Postgres table partitioned by RANGE on that date: one part per month that holds
 * rows, and a default part for the rows without a date (or with one outside the years 1000 to 9998).
 * A question about a period then reads the parts of that period only. Below the threshold a table is
 * stored plain, because many small parts slow the planner down.
 *
 * WHICH DATE (monthFieldOf): the date field a measure reads the table by (the field a save marked
 * `indexReason: "measure_date"`, measureCanonical.mts), else the table's only date field; none of the
 * two, no storage per month. Nothing is stored in the data model: the choice follows the measures.
 *
 * WHEN. Only a whole refresh switches between plain and per month (refreshFill.mts): the next table is
 * made in the shape the live table has, with a part per month the live table has; after the fill
 * `settleNext` converts it when its row count says otherwise (one copy, at the refresh that crosses
 * the threshold), or moves the rows of new months out of the default part into parts of their own and
 * drops the parts left empty. The swap (shadowSwap.mts) gives the parts their live names. A refresh
 * in parts whose table should change shape runs whole instead (refreshParts.mts, reason `storage`).
 * A table whose rows fall in more months than STUDIO_WH_PARTITION_MAX_PARTS stays plain (monthCap.mts).
 *
 * ELSEWHERE. A data model save that retypes or removes the date a table is stored by puts it back to
 * plain first (monthSave.mts); moving an app to its own database carries it as a plain table
 * (stores/lib/pgSchemaCopy.mts). Either way its next whole refresh decides again.
 *
 * LOCKS. Attaching a part to a table with a default part locks that default part while Postgres checks
 * that none of its rows belong to the new month: a refresh in parts that brings in a new month makes the
 * questions that read the default part wait that long (a short moment: it holds only undated rows).
 *
 * KEYS. Postgres keeps an index unique across parts only when it holds the date, so the row id and a
 * declared key without the date are plain indexes on a table stored per month, and `assertKeysUnique`
 * checks them at every refresh: rows that repeat one fail it (code 23505, refreshRun.mts says
 * `keys_not_unique`) and the table keeps its rows.
 *
 * NAMES (in the erase register through modelCopies.mts): the live parts `_bf_m_<tableId>_<YYYYMM>` and
 * `_bf_m_<tableId>_none`; the parts of a next table `_bf_mn_…`; a part a period rebuild makes
 * `_bf_mr_…` and a table being converted `_bf_mc_<tableId>`, both only inside one transaction.
 * Statistics: a part made by a merge, a rebuild or a move out of the default part is analysed in the
 * transaction that fills it, before anyone reads it.
 */

import { createRequire } from 'node:module';

import { isModelTable, nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { pictureOf } from '../../core/dataEngine/recipeSteps/picture.mts';
import { envInt } from '../../utils/envNumber.mts';
import type { JobAnswer } from './jobKinds.mts';
import { entityStepIndex } from './modelHistory.mts';
import { noteMonths, notedMonths, overCap } from './monthCap.mts';
import { pkNextName } from './modelIndexes.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

const nodeRequire = createRequire(import.meta.url);
const { pgType } = nodeRequire('../../core/dataEngine/dataModel/ddl') as { pgType: (f: unknown) => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** The date a table is stored per month by. */
export type MonthField = { key: string; type: 'date' | 'datetime' };
/** Where a part lives: under the live table, the next table, or made by a period rebuild. */
export type Stage = 'live' | 'next' | 'rebuild';

/** The fewest rows a model table holds before it is stored per month (0: never). */
export function partitionMinRows(): number {
    return envInt('STUDIO_WH_PARTITION_MIN_ROWS', 5_000_000, { min: 0 });
}

/** The date a model table would be stored per month by (the header), or null. */
export function monthFieldOf(t: unknown): MonthField | null {
    if (!isObject(t) || !isModelTable(t) || pictureOf(t) || entityStepIndex(t) >= 0) return null;
    const dates = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).filter((f) => f.type === 'date' || f.type === 'datetime');
    const read = dates.find((f) => f.indexed === true && f.indexReason === 'measure_date');
    const chosen = read ?? (dates.length === 1 ? dates[0] : undefined);
    return chosen ? { key: String(chosen.key), type: chosen.type === 'datetime' ? 'datetime' : 'date' } : null;
}

/** Whether a table of `rows` rows is stored per month. */
export function wantsMonths(table: Pick<SwapTable, 'months'>, rows: number): boolean {
    const min = partitionMinRows();
    return !!table.months && min > 0 && rows >= min;
}

// ── Names and months ────────────────────────────────────────────────────────

const PREFIX: Record<Stage, string> = { live: '_bf_m_', next: '_bf_mn_', rebuild: '_bf_mr_' };
const NONE = 'none';

/** A part's name: `month` is YYYYMM, or `none` for the default part. */
export const monthPartName = (stage: Stage, tableId: string, month: string): string => `${PREFIX[stage]}${tableId}_${month}`;
/** A table being converted between plain and per month, inside one transaction. */
export const convertName = (tableId: string): string => `_bf_mc_${tableId}`;

/** True for a part of a live model table stored per month. */
export function isLivePartName(name: string): boolean {
    return /^_bf_m_tbl_[a-z0-9_]{1,40}_(\d{6}|none)$/.test(name);
}

/** True for a part of a next table, a part a period rebuild makes, or a table being converted. */
export function isWorkPartName(name: string): boolean {
    return /^_bf_m[nr]_tbl_[a-z0-9_]{1,40}_(\d{6}|none)$/.test(name) || /^_bf_mc_tbl_[a-z0-9_]{1,40}$/.test(name);
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0');

/** A month (YYYYMM) a part can be made for. */
export function isMonth(m: string): boolean {
    const y = Number(m.slice(0, 4));
    const mo = Number(m.slice(4));
    return m.length === 6 && Number.isInteger(y) && Number.isInteger(mo) && y >= 1000 && y <= 9998 && mo >= 1 && mo <= 12;
}

/** The first day of year `y`, month `m`, as a literal of the column's type (UTC for a date and time). */
const dayLiteral = (y: number, m: number, type: MonthField['type']): string => `'${pad(y, 4)}-${pad(m, 2)}-01${type === 'datetime' ? ' 00:00:00+00' : ''}'`;

/** The bounds of a month as literals: from its first day up to the first day of the next. */
export function monthBounds(month: string, type: MonthField['type']): [string, string] {
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(4));
    return [dayLiteral(y, m, type), m === 12 ? dayLiteral(y + 1, 1, type) : dayLiteral(y, m + 1, type)];
}

/** The months between two months, both included. */
export function monthsFromTo(first: string, last: string): string[] {
    const out: string[] = [];
    for (let y = Number(first.slice(0, 4)), m = Number(first.slice(4)); `${pad(y, 4)}${pad(m, 2)}` <= last;) {
        out.push(`${pad(y, 4)}${pad(m, 2)}`);
        if (++m > 12) { m = 1; y++; }
    }
    return out;
}

/** The months that hold rows of `relation` (by its date `f`), in order. */
export async function monthsIn(run: Run, relation: string, f: MonthField): Promise<string[]> {
    const col = qi(f.key);
    const expr = f.type === 'datetime' ? `to_char(${col} AT TIME ZONE 'UTC', 'YYYYMM')` : `to_char(${col}, 'YYYYMM')`;
    const { rows } = await run(`SELECT DISTINCT ${expr} AS m FROM ${qi(relation)} WHERE ${col} >= ${dayLiteral(1000, 1, f.type)} AND ${col} < ${dayLiteral(9999, 1, f.type)}`);
    return rows.map((r) => String(r.m)).filter(isMonth).sort();
}

// ── The catalogue ───────────────────────────────────────────────────────────

/** The date a table is partitioned by, as the catalogue says; null for a plain table or none. */
export async function monthlyBy(run: Run, name: string): Promise<MonthField | null> {
    const { rows } = await run(
        `SELECT a.attname AS col, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type FROM pg_catalog.pg_partitioned_table p
           JOIN pg_catalog.pg_attribute a ON a.attrelid = p.partrelid AND a.attnum = p.partattrs[0] WHERE p.partrelid = to_regclass(?)`,
        [qi(name)],
    );
    return rows[0] ? { key: String(rows[0].col), type: String(rows[0].type) === 'date' ? 'date' : 'datetime' } : null;
}

/** The parts of a table stored per month: name, and month (null for the default part). */
async function partsOf(run: Run, parent: string): Promise<Array<{ name: string; month: string | null }>> {
    const { rows } = await run(
        `SELECT c.relname AS name, pg_catalog.pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT' AS dflt FROM pg_catalog.pg_inherits i
           JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = to_regclass(?) ORDER BY c.relname`,
        [qi(parent)],
    );
    return rows.map((r) => ({ name: String(r.name), month: r.dflt === true ? null : String(r.name).slice(-6) }));
}

/** The month parts of every table of the app's schema stored per month, by table name (for the views). */
export const MONTHLY_TABLES_SQL = `SELECT p.relname AS name, (SELECT count(*) FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = p.oid AND pg_catalog.pg_get_expr(c.relpartbound, c.oid) <> 'DEFAULT') AS parts
  FROM pg_catalog.pg_class p WHERE p.relkind = 'p' AND p.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema())`;

/** The month parts per table stored per month (MONTHLY_TABLES_SQL through a read); empty when the catalogue cannot be read. */
export async function monthlyTables(read: (sql: string, params: unknown[]) => Promise<Obj[]>): Promise<Map<string, number>> {
    const rows = await read(MONTHLY_TABLES_SQL, []).catch(() => [] as Obj[]);
    return new Map(rows.map((r) => [String(r.name), Number(r.parts)]));
}

/** A done refresh's record with the month parts of its table when it is stored per month (the run record says it). */
export async function withStorage(answer: JobAnswer, tableKey: string, tx: <T>(fn: (run: Run) => Promise<T>) => Promise<T>): Promise<JobAnswer> {
    if (!('status' in answer) || answer.status !== 'done' || !isObject(answer.refreshMode)) return answer;
    const parts = await tx(async (run) => ((await monthlyBy(run, tableKey)) ? (await partsOf(run, tableKey)).filter((p) => p.month !== null).length : null)).catch(() => null);
    return parts === null ? answer : { ...answer, refreshMode: { ...answer.refreshMode, parts } };
}

// ── Making and filling parts ────────────────────────────────────────────────

/** The columns of a model table (the system columns, then its fields), as a refresh makes them. */
export function columnsDdl(table: SwapTable): string[] {
    return ['"id" TEXT NOT NULL', '"created_at" TIMESTAMPTZ', '"updated_at" TIMESTAMPTZ', '"created_by" TEXT', '"org_id" TEXT', ...table.fields.map((f) => `${qi(f.key)} ${pgType(f)}`)];
}

const columnNames = (table: SwapTable): string => ['"id"', '"created_at"', '"updated_at"', '"created_by"', '"org_id"', ...table.fields.map((f) => qi(f.key))].join(', ');

/** A table stored per month by `f`, with its default part (no month parts yet). */
export function monthlyTableSql(table: SwapTable, name: string, stage: Stage, f: MonthField): string[] {
    return [
        `CREATE TABLE ${qi(name)} (${columnsDdl(table).join(', ')}) PARTITION BY RANGE (${qi(f.key)})`,
        `CREATE TABLE ${qi(monthPartName(stage, table.id, NONE))} PARTITION OF ${qi(name)} DEFAULT`,
    ];
}

/** A part for every month of `months` that `parent` has none for; answers the parts it made. */
export async function ensureParts(run: Run, parent: string, stage: Stage, at: { id: string; f: MonthField }, months: readonly string[]): Promise<string[]> {
    const have = new Set((await partsOf(run, parent)).map((p) => p.month));
    const made: string[] = [];
    for (const m of months.filter((x) => isMonth(x) && !have.has(x))) {
        const part = monthPartName(stage, at.id, m);
        const [from, to] = monthBounds(m, at.f.type);
        await run(`CREATE TABLE ${qi(part)} (LIKE ${qi(parent)} INCLUDING DEFAULTS)`);
        await run(`ALTER TABLE ${qi(parent)} ATTACH PARTITION ${qi(part)} FOR VALUES FROM (${from}) TO (${to})`);
        made.push(part);
    }
    return made;
}

/** The rows of months that landed in the default part move to parts of their own; parts left without rows go (a next table only). */
async function settleDefault(run: Run, parent: string, at: { id: string; f: MonthField }): Promise<void> {
    const dflt = monthPartName('next', at.id, NONE);
    const col = qi(at.f.key);
    for (const m of await monthsIn(run, dflt, at.f)) {
        const part = monthPartName('next', at.id, m);
        const [from, to] = monthBounds(m, at.f.type);
        const inMonth = `${col} >= ${from} AND ${col} < ${to}`;
        await run(`CREATE TABLE ${qi(part)} (LIKE ${qi(parent)} INCLUDING DEFAULTS)`);
        await run(`INSERT INTO ${qi(part)} SELECT * FROM ${qi(dflt)} WHERE ${inMonth}`);
        await run(`DELETE FROM ${qi(dflt)} WHERE ${inMonth}`);
        await run(`ANALYZE ${qi(part)}`);
        await run(`ALTER TABLE ${qi(parent)} ATTACH PARTITION ${qi(part)} FOR VALUES FROM (${from}) TO (${to})`);
    }
    for (const p of await partsOf(run, parent)) {
        if (p.month === null || (await run(`SELECT EXISTS (SELECT 1 FROM ${qi(p.name)}) AS any`)).rows[0]?.any === true) continue;
        await run(`ALTER TABLE ${qi(parent)} DETACH PARTITION ${qi(p.name)}`);
        await run(`DROP TABLE ${qi(p.name)}`);
    }
}

/** `relation`, a plain table of `table`'s columns, stored per month by `f` instead (one copy of its rows); `f.months`: its months, when counted already. */
export async function toMonths(run: Run, table: SwapTable, relation: string, stage: Stage, f: MonthField & { months?: readonly string[] }): Promise<void> {
    const staging = convertName(table.id);
    await run(`DROP TABLE IF EXISTS ${qi(staging)}`);
    for (const sql of monthlyTableSql(table, staging, stage, f)) await run(sql);
    await ensureParts(run, staging, stage, { id: table.id, f }, f.months ?? await monthsIn(run, relation, f));
    const cols = columnNames(table);
    await run(`INSERT INTO ${qi(staging)} (${cols}) SELECT ${cols} FROM ${qi(relation)}`);
    await run(`DROP TABLE ${qi(relation)}`);
    await run(`ALTER TABLE ${qi(staging)} RENAME TO ${qi(relation)}`);
}

/** `relation`, a table stored per month, stored plain instead, with its row id's key under `pk`. */
async function toPlain(run: Run, table: SwapTable, relation: string, pk: string): Promise<void> {
    const staging = convertName(table.id);
    await run(`DROP TABLE IF EXISTS ${qi(staging)}`);
    await run(`CREATE TABLE ${qi(staging)} (${[...columnsDdl(table), `CONSTRAINT ${qi(pk)} PRIMARY KEY ("id")`].join(', ')})`);
    const cols = columnNames(table);
    await run(`INSERT INTO ${qi(staging)} (${cols}) SELECT ${cols} FROM ${qi(relation)}`);
    await run(`DROP TABLE ${qi(relation)}`);
    await run(`ALTER TABLE ${qi(staging)} RENAME TO ${qi(relation)}`);
}

/** The months of the live table when it is stored per month by the date the table would be (the next table's shape), else null. */
export async function liveMonths(run: Run, table: SwapTable): Promise<string[] | null> {
    const by = table.months ? await monthlyBy(run, table.key) : null;
    if (!by || by.key !== table.months?.key) return null;
    return (await partsOf(run, table.key)).map((p) => p.month).filter((m): m is string => m !== null);
}

/**
 * After the fill, before the indexes: the next table in the shape its `rows` ask for (the header,
 * WHEN). Answers whether it is stored per month.
 */
export async function settleNext(run: Run, table: SwapTable, rows: number): Promise<boolean> {
    const next = nextTableName(table.id);
    const want = wantsMonths(table, rows) ? table.months as MonthField : null;
    const by = await monthlyBy(run, next);
    if (want && by?.key === want.key) {
        await settleDefault(run, next, { id: table.id, f: want });
        const months = (await partsOf(run, next)).filter((p) => p.month !== null).length;
        if (!overCap(months)) return true;
        await toPlain(run, table, next, pkNextName(table.id));
        await noteMonths(run, next, want, months);
        return false;
    }
    if (by) await toPlain(run, table, next, pkNextName(table.id));
    if (!want) return false;
    const months = await monthsIn(run, next, want);
    // Too many months for parts (monthCap.mts): plain, with the count on its date column.
    if (overCap(months.length)) { await noteMonths(run, next, want, months.length); return false; }
    await toMonths(run, table, next, 'next', { ...want, months });
    return true;
}

/**
 * Whether the live table's shape differs from the one its `rows` ask for (a refresh in parts then runs
 * whole). Stored per month with more parts than the cap, it asks for plain; plain with a note that its
 * months are over the cap (monthCap.mts), it stays so.
 */
export async function shapeChanges(run: Run, table: Pick<SwapTable, 'key' | 'months'>, rows: number): Promise<boolean> {
    const by = await monthlyBy(run, table.key);
    let want = wantsMonths(table, rows) ? table.months as MonthField : null;
    if (want && by?.key === want.key && overCap((await partsOf(run, table.key)).filter((p) => p.month !== null).length)) want = null;
    else if (want && !by && overCap((await notedMonths(async (s, p) => (await run(s, p)).rows, table.key, want)) ?? 0)) want = null;
    return (by?.key ?? null) !== (want?.key ?? null);
}

/** At the swap: the parts of the next table, now the live table's, under their live names. */
export async function renameLiveParts(run: Run, table: SwapTable): Promise<void> {
    for (const p of await partsOf(run, table.key)) {
        const live = monthPartName('live', table.id, p.month ?? NONE);
        if (p.name !== live) await run(`ALTER TABLE ${qi(p.name)} RENAME TO ${qi(live)}`);
    }
}

// ── Keys ────────────────────────────────────────────────────────────────────

/** Rows that repeat a key of a table stored per month: the code of a unique violation, so the refresh says `keys_not_unique`. */
export class KeysRepeat extends Error {
    code = '23505';
    constructor(columns: string[]) { super(`Rows repeat the key ${columns.join(', ')}.`); }
}

/**
 * The keys Postgres cannot keep unique across parts (the row id, a declared key without the date),
 * checked on `relation`: over every row, or over the values of the rows of `only` (a table of the
 * transaction) after a merge. A row with an empty key column repeats nothing, as in a unique index.
 */
export async function assertKeysUnique(run: Run, relation: string, table: SwapTable, by: MonthField, only?: string): Promise<void> {
    for (const key of [['id'], ...(table.keys ?? []).filter((k) => !k.includes(by.key))]) {
        const cols = key.map(qi).join(', ');
        const scope = only ? ` AND (${cols}) IN (SELECT ${cols} FROM ${qi(only)})` : '';
        const { rows } = await run(`SELECT 1 AS d FROM ${qi(relation)} WHERE ${key.map((c) => `${qi(c)} IS NOT NULL`).join(' AND ')}${scope} GROUP BY ${cols} HAVING count(*) > 1 LIMIT 1`);
        if (rows.length) throw new KeysRepeat(key);
    }
}

/**
 * Before the rows of `rows` (a table of the transaction) go into a live table stored per month: a part
 * for every month they hold that has none (but the months in `skip`). Answers what to do after the
 * insert (the new parts analysed, the keys checked over those rows), or null for a plain table.
 */
export async function intoMonths(run: Run, table: SwapTable, rows: string, skip: readonly string[] = []): Promise<(() => Promise<void>) | null> {
    const by = await monthlyBy(run, table.key);
    if (!by) return null;
    const made = await ensureParts(run, table.key, 'live', { id: table.id, f: by }, (await monthsIn(run, rows, by)).filter((m) => !skip.includes(m)));
    return async () => {
        for (const p of made) await run(`ANALYZE ${qi(p)}`);
        await assertKeysUnique(run, table.key, table, by, rows);
    };
}
