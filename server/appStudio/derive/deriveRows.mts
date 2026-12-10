/**
 * Reading the rows of an app table (its own storage) for the derive rules: a page at a time in
 * the order of the row id, with each stored value in the form a rule reads and an import hands
 * over (deriveCast.mts storedValue), so a rule gives the same answer for a stored row as for a
 * row of a file. Record ids are random, so the first rows by id are also a fair sample.
 */

import { createRequire } from 'node:module';
import { storedValue } from './deriveCast.mts';
import { hasStoredColumn, type DeriveField, type DeriveTable, type Obj } from './deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);

type App = { id: string; userId: string; organizationId?: string | null };
export type RowSnapshot = Record<string, string | null>;
export type RowsDeps = {
    query?: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    /** The compared columns as SQL text, without the conversions used by the rule engine. */
    snapshots?: Map<string, RowSnapshot>;
};

const base = nodeRequire('../../core/dataEngine/queryCompilerBase') as { qi: (n: string) => string };
const rowsOf = (result: unknown): Obj[] => (Array.isArray(result) ? result : ((result as { rows?: Obj[] } | null)?.rows || [])) as Obj[];

function queryOf(deps: RowsDeps): NonNullable<RowsDeps['query']> {
    return deps.query || ((...a) => (nodeRequire('../../stores/studioAppDbStore') as { query: NonNullable<RowsDeps['query']> }).query(...a));
}

/** The fields among `keys` that have a column to read. */
export function storedFields(table: DeriveTable, keys: Iterable<string>): DeriveField[] {
    const byKey = new Map((table.fields || []).map((field) => [field.key, field]));
    return [...new Set(keys)].map((k) => byKey.get(k)).filter((field): field is DeriveField => hasStoredColumn(field));
}

function projection(fields: DeriveField[], snapshots: RowsDeps['snapshots']): string {
    const names = ['id', ...fields.map((field) => field.key).filter((key) => key !== 'id')];
    const cols = names.map(base.qi);
    if (snapshots) cols.push(...fields.map((field, i) => `CAST(${base.qi(field.key)} AS TEXT) AS "_derive_snapshot_${i}"`));
    return cols.join(', ');
}

function readableRow(row: Obj, fields: DeriveField[], snapshots: RowsDeps['snapshots']): Obj {
    const id = String(row.id);
    if (snapshots) snapshots.set(id, Object.fromEntries(fields.map((f, i) => [f.key, row[`_derive_snapshot_${i}`] as string | null])));
    return { id, ...Object.fromEntries(fields.map((field) => [field.key, storedValue(row[field.key], field.type)])) };
}

/** The next `limit` rows after the row `after` (null: from the start), as { id, ...fields }. */
export async function readPage(app: App, table: DeriveTable, fields: DeriveField[], page: { after: string | null; limit: number }, deps: RowsDeps = {}): Promise<Obj[]> {
    const cols = projection(fields, deps.snapshots);
    const where = page.after === null ? '' : ` WHERE ${base.qi('id')} > ?`;
    const sql = `SELECT ${cols} FROM ${base.qi(table.key)}${where} ORDER BY ${base.qi('id')} LIMIT ${Math.max(1, Math.floor(page.limit))}`;
    const rows = rowsOf(await queryOf(deps)(app.userId, app.id, sql, page.after === null ? [] : [page.after]));
    return rows.map((row) => readableRow(row, fields, deps.snapshots));
}

/** Ids per read of rows by id. */
const IDS_PER_READ = 500;

/** The rows with these ids (those that exist), as { id, ...fields }, in no particular order. */
export async function readRows(app: App, table: DeriveTable, fields: DeriveField[], ids: string[], deps: RowsDeps = {}): Promise<Obj[]> {
    const cols = projection(fields, deps.snapshots);
    const out: Obj[] = [];
    const wanted = [...new Set(ids.map(String))];
    for (let at = 0; at < wanted.length; at += IDS_PER_READ) {
        const chunk = wanted.slice(at, at + IDS_PER_READ);
        const sql = `SELECT ${cols} FROM ${base.qi(table.key)} WHERE ${base.qi('id')} IN (${chunk.map(() => '?').join(', ')})`;
        out.push(...rowsOf(await queryOf(deps)(app.userId, app.id, sql, chunk)).map((row) => readableRow(row, fields, deps.snapshots)));
    }
    return out;
}

/** How many rows the table holds. */
export async function countRows(app: App, table: DeriveTable, deps: RowsDeps = {}): Promise<number> {
    const rows = rowsOf(await queryOf(deps)(app.userId, app.id, `SELECT COUNT(*) AS n FROM ${base.qi(table.key)}`, []));
    return Math.max(0, Number(rows[0]?.n) || 0);
}

/**
 * Up to `limit` different non-empty values of one field, from a spread of the table (at most
 * `scan` rows are looked at).
 */
export async function distinctValues(app: App, table: DeriveTable, field: DeriveField, opts: { limit: number; scan: number }, deps: RowsDeps = {}): Promise<string[]> {
    const seen = new Set<string>();
    let after: string | null = null;
    let read = 0;
    while (read < opts.scan && seen.size < opts.limit) {
        const page: Obj[] = await readPage(app, table, [field], { after, limit: Math.min(1000, opts.scan - read) }, deps);
        if (!page.length) break;
        for (const row of page) {
            const value = row[field.key];
            const text = value === null || value === undefined ? '' : String(value).trim();
            if (text && seen.size < opts.limit) seen.add(text);
        }
        read += page.length;
        after = String(page[page.length - 1].id);
    }
    return [...seen];
}
