/**
 * Cowork content written before it was sealed (./coworkSeal.mts): an item's instructions and last result, a run's
 * answer, review, activity and context, and the same two columns of the older ai_tasks rows, sealed under the owner's
 * key. migrations/cowork-seal-2026-12.js runs it from boot; the rows still to go are the job `cowork_runs`
 * (security/conversionProgress.mts).
 *
 * What is left is read from the data (a value that is not an envelope), so a rerun picks up where the last one
 * stopped. Each row is written compare-and-set on the columns it read: a row that changed in between is left for the
 * next run. An owner whose key cannot be had now (zero-knowledge with automations off) is counted as waiting; any other
 * failure is counted as failed.
 */

import { isScopeRefusal } from '../../security/scopeSeal.mts';
import { ITEM_COLUMNS, RUN_COLUMNS, TASK_COLUMNS, sealColumn, type Kind } from './coworkSeal.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
}
export interface ConversionOut { converted: number; waiting: number; failed: number; remaining: number }

const BATCH = 200;
const TABLES: ReadonlyArray<{ kind: Kind; table: string; columns: readonly string[] }> = [
    { kind: 'item', table: 'cowork_schedules', columns: ITEM_COLUMNS },
    { kind: 'run', table: 'cowork_runs', columns: RUN_COLUMNS },
    { kind: 'task', table: 'ai_tasks', columns: TASK_COLUMNS },
];

const defaultDb = (): Db => nodeRequire('../../db.js') as Db;
const changed = (r: unknown): boolean => Number((r as { rowCount?: number } | null)?.rowCount ?? 1) > 0;
/** Envelopes start with their version tag; anything else that is there is still in clear. */
const clearSql = (columns: readonly string[]): string => `(${columns.map((c) => `(${c} IS NOT NULL AND ${c} NOT LIKE 'e2.%')`).join(' OR ')})`;
const isClear = (v: unknown): boolean => v !== null && v !== undefined && !String(v).startsWith('e2.');

async function present(db: Db, table: string): Promise<boolean> {
    const r = await db.getOne('SELECT to_regclass($1) IS NOT NULL AS present', [table]);
    return r?.present === true;
}

async function convertRow(db: Db, kind: Kind, table: string, columns: readonly string[], row: Row): Promise<boolean> {
    const params: unknown[] = [];
    const sets: string[] = [];
    for (const col of columns) {
        if (!isClear(row[col])) continue;
        params.push(await sealColumn(kind, String(row.id), String(row.user_id), col, row[col]));
        sets.push(`${col} = $${params.length}`);
    }
    if (sets.length === 0) return false;
    const where = columns.map((col) => {
        params.push(row[col] ?? null);
        return `${col} IS NOT DISTINCT FROM $${params.length}::text`;
    });
    params.push(row.id);
    return changed(await db.run(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $${params.length} AND ${where.join(' AND ')}`, params));
}

async function convertTable(db: Db, spec: (typeof TABLES)[number], out: ConversionOut): Promise<void> {
    const { kind, table, columns } = spec;
    let after = '';
    for (;;) {
        const rows = await db.getAll(
            `SELECT id, user_id, ${columns.join(', ')} FROM ${table} WHERE id > $1 AND ${clearSql(columns)} ORDER BY id LIMIT ${BATCH}`, [after]);
        for (const row of rows) {
            try {
                if (await convertRow(db, kind, table, columns, row)) out.converted += 1;
            } catch (err) {
                if (isScopeRefusal(err)) out.waiting += 1;
                else out.failed += 1;
            }
        }
        if (rows.length < BATCH) return;
        after = String((rows[rows.length - 1] as Row).id);
    }
}

/** Rows with any of their content still in clear, over the three tables. */
export async function remainingCowork(db: Db = defaultDb()): Promise<number> {
    let n = 0;
    for (const { table, columns } of TABLES) {
        if (!await present(db, table)) continue;
        const r = await db.getOne(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${clearSql(columns)}`);
        n += Number(r?.n) || 0;
    }
    return n;
}

/** Seal what is still in clear, table by table. */
export async function convertCowork(db: Db = defaultDb()): Promise<ConversionOut> {
    const out: ConversionOut = { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    for (const spec of TABLES) {
        if (await present(db, spec.table)) await convertTable(db, spec, out);
    }
    out.remaining = await remainingCowork(db);
    return out;
}
