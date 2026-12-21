/**
 * Moving an App Studio app from SQLite to Postgres: the rows (studioPgMigration.mts is the
 * whole move).
 *
 * A table is read with one SQLite cursor and written in multi-row INSERTs, so a table of a few
 * hundred thousand rows never sits in memory as a whole. Every value goes through
 * studioPgMigrationValues.coerceForPg. A relation value that points at a row that is not there
 * (SQLite never checked the rows that were in the table when the relation was added) is stored
 * as empty and counted per column: the foreign key the table gets afterwards would refuse it,
 * and with it the whole app. The links of a many relation live in a junction table of their own
 * and are copied after the tables they join; a link to a row that is gone is left behind and
 * counted.
 *
 * Counts must be equal before the move commits: every row SQLite gave is a row Postgres has.
 */

import { createRequire } from 'node:module';
import { OUTBOX, CREATE_OUTBOX } from '../../stores/lib/retentionAttachmentOutbox.mts';

import { coerceForPg, SYSTEM_FIELDS } from './studioPgMigrationValues.mts';
import type { Problem, ValueField } from './studioPgMigrationValues.mts';
import { qi, physicalTables } from './studioPgMigrationSchema.mts';
import type { DataModel, ModelField, ModelTable, Queryable } from './studioPgMigrationSchema.mts';

const nodeRequire = createRequire(import.meta.url);

const { isAlterPhysical } = nodeRequire('./dataModel/ddl') as { isAlterPhysical(field: unknown): boolean };
const { computedTriggerSite } = nodeRequire('../../stores/lib/pgAppEngineHelpers') as { computedTriggerSite(err: unknown): { fn: string; line: number } | null };
const { isManyRelation, junctionName, JUNCTION_SOURCE, JUNCTION_TARGET } = nodeRequire('./dataModel/linkedFields') as {
    isManyRelation(field: unknown): boolean;
    junctionName(tableId: string, fieldId: string): string;
    JUNCTION_SOURCE: string;
    JUNCTION_TARGET: string;
};

/** The part of better-sqlite3 the copy reads through. */
export type SqliteDb = {
    prepare(sql: string): {
        all(...params: unknown[]): Array<Record<string, unknown>>;
        get(...params: unknown[]): Record<string, unknown> | undefined;
        iterate(...params: unknown[]): IterableIterator<Record<string, unknown>>;
    };
    close(): void;
};

export type ValueProblem = { table: string; rowId: unknown; column: string; reason: string };
export type DanglingRelation = { table: string; column: string; rows: number; sampleRowIds: string[] };
export type TableCount = { sqliteRows: number; pgRows: number };
export type JunctionCount = TableCount & { dangling: number };

export type CopyReport = {
    /** The first MAX_REPORTED_PROBLEMS values that were repaired or emptied. */
    coercionFallbacks: ValueProblem[];
    /** How many there were in all. */
    coercionCount: number;
    danglingRelations: DanglingRelation[];
    notes: string[];
};

export type CopyCtx = { client: Queryable; db: SqliteDb | null; model: DataModel; report: CopyReport; log: (line: string) => void };

/** Rows per INSERT. Postgres takes 65,535 parameters per statement; MAX_PARAMS keeps a wide table under it. */
export const BATCH_ROWS = 500;
const MAX_PARAMS = 60_000;
const SPOT_CHECK_ROWS = 20;
export const MAX_REPORTED_PROBLEMS = 200;
const DANGLING_SAMPLE = 10;

function sqliteHasTable(db: SqliteDb, name: string): boolean {
    return !!db.prepare(`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
}

/** The columns of a SQLite table, generated ones included (table_info leaves those out). */
function sqliteColumns(db: SqliteDb, table: string): Set<string> {
    return new Set(db.prepare(`PRAGMA table_xinfo(${qi(table)})`).all().map((c) => String(c.name)));
}

type RowError = { code?: string; column?: string; constraint?: string; where?: string };

/** A row Postgres refused, named without its values. */
function rowRefused(table: string, rowId: unknown, err: RowError): Error {
    const parts = [err.code ? `SQLSTATE ${err.code}` : 'no SQLSTATE'];
    if (err.column) parts.push(`column "${err.column}"`);
    if (err.constraint) parts.push(`constraint "${err.constraint}"`);
    // The SQLSTATE, the column and the trigger line a stored computed field failed on travel
    // along (never a value), so the failure can name the reason and the field.
    return Object.assign(new Error(`row ${String(rowId)} of table "${table}" was refused by Postgres (${parts.join(', ')})`),
        { code: err.code, column: err.column, rowId: String(rowId), computedTrigger: computedTriggerSite(err) });
}

type Insert = { table: string; columns: string[]; conflict?: string };

function insertSql(target: Insert, rows: number): string {
    const width = target.columns.length;
    const tuples: string[] = [];
    for (let r = 0; r < rows; r++) {
        const holes = target.columns.map((_c, i) => `$${r * width + i + 1}`);
        tuples.push(`(${holes.join(',')})`);
    }
    return `INSERT INTO ${qi(target.table)} (${target.columns.map(qi).join(',')}) VALUES ${tuples.join(',')}${target.conflict || ''}`;
}

/**
 * Write one batch. When Postgres refuses it the batch is tried again row by row, so the error
 * names the row; that error ends the app's move (the count would no longer match).
 */
async function insertBatch(client: Queryable, target: Insert, rows: unknown[][]): Promise<void> {
    if (rows.length === 0) return;
    await client.query('SAVEPOINT studio_pg_rows');
    try {
        await client.query(insertSql(target, rows.length), rows.flat());
        await client.query('RELEASE SAVEPOINT studio_pg_rows');
        return;
    } catch {
        await client.query('ROLLBACK TO SAVEPOINT studio_pg_rows');
    }
    for (const row of rows) {
        try {
            await client.query(insertSql(target, 1), row);
        } catch (e) {
            throw rowRefused(target.table, row[0], e as RowError);
        }
    }
}

function batchSize(columns: number): number {
    return Math.max(1, Math.min(BATCH_ROWS, Math.floor(MAX_PARAMS / Math.max(1, columns))));
}

function noteProblems(report: CopyReport, table: string, rowId: unknown, problems: Problem[]): void {
    for (const p of problems) {
        report.coercionCount += 1;
        if (report.coercionFallbacks.length < MAX_REPORTED_PROBLEMS) report.coercionFallbacks.push({ table, rowId, ...p });
    }
}

/**
 * Per relation column of the table: the ids of the rows whose value points at a row that is not
 * in the target table. Only relations that get a foreign key are looked at.
 */
function danglingRows(ctx: CopyCtx, table: ModelTable, columns: ModelField[]): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const db = ctx.db as SqliteDb;
    const keyById = new Map(physicalTables(ctx.model).map((t) => [t.id, t.key]));
    for (const field of columns) {
        if (field.type !== 'relation' || !field.relation || field.relation.fk === false) continue;
        const targetKey = keyById.get(String(field.relation.table));
        if (!targetKey) continue;
        const col = qi(field.key);
        const missing = sqliteHasTable(db, targetKey) ? ` AND ${col} NOT IN (SELECT ${qi('id')} FROM ${qi(targetKey)})` : '';
        const rows = db.prepare(`SELECT ${qi('id')} AS id FROM ${qi(table.key)} WHERE ${col} IS NOT NULL AND ${col} <> ''${missing}`).all();
        if (rows.length === 0) continue;
        const ids = rows.map((r) => String(r.id));
        out.set(field.key, new Set(ids));
        ctx.report.danglingRelations.push({ table: table.key, column: field.key, rows: ids.length, sampleRowIds: ids.slice(0, DANGLING_SAMPLE) });
    }
    return out;
}

type RowShape = { table: ModelTable; fields: ValueField[]; dangling: Map<string, Set<string>> };

/** One SQLite row as the parameters of its INSERT, in the order of `shape.fields`. */
function rowParams(ctx: CopyCtx, shape: RowShape, row: Record<string, unknown>): unknown[] {
    const problems: Problem[] = [];
    const params = shape.fields.map((field) => {
        const gone = shape.dangling.get(field.key);
        if (gone && gone.has(String(row.id))) return null;
        return coerceForPg(row[field.key], field, problems);
    });
    if (problems.length) noteProblems(ctx.report, shape.table.key, row.id, problems);
    return params;
}

/** Counts must match, and a sample of ids must be found: a move that lost or mangled a row never commits. */
async function verifyTable(client: Queryable, table: string, sqliteRows: number, sampleIds: unknown[]): Promise<TableCount> {
    const counted = await client.query(`SELECT COUNT(*)::int AS count FROM ${qi(table)}`);
    const pgRows = Number(counted.rows[0].count);
    if (pgRows !== sqliteRows) throw new Error(`row count mismatch for ${table}: sqlite ${sqliteRows} vs pg ${pgRows}`);
    const sample = sampleIds.filter((id) => typeof id === 'string' && id);
    if (sample.length) {
        const found = await client.query(`SELECT id FROM ${qi(table)} WHERE id = ANY($1::text[])`, [sample]);
        if (found.rows.length !== sample.length) throw new Error(`spot check failed for ${table}: ${found.rows.length}/${sample.length} ids found`);
    }
    return { sqliteRows, pgRows };
}

/**
 * Copy the rows of one table. `table` is the table as the model has it: a plain field's value
 * travels from SQLite (also one the owner turned from a computed field into a plain one before
 * the move, so the value SQLite computed stays), and a computed field is left to Postgres.
 */
export async function copyTable(ctx: CopyCtx, table: ModelTable): Promise<TableCount> {
    const { db, client } = ctx;
    if (!db) return verifyTable(client, table.key, 0, []);
    if (!sqliteHasTable(db, table.key)) {
        ctx.report.notes.push(`table "${table.key}" was not in the SQLite database; it starts empty`);
        return verifyTable(client, table.key, 0, []);
    }
    const inSqlite = sqliteColumns(db, table.key);
    const modelFields = (table.fields || []).filter((f) => isAlterPhysical(f));
    const fields = [...SYSTEM_FIELDS, ...modelFields].filter((f) => inSqlite.has(f.key));
    const shape: RowShape = { table, fields, dangling: danglingRows(ctx, table, modelFields.filter((f) => inSqlite.has(f.key))) };
    const target: Insert = { table: table.key, columns: fields.map((f) => f.key) };
    const size = batchSize(fields.length);

    let batch: unknown[][] = [];
    let total = 0;
    const sample: unknown[] = [];
    for (const row of db.prepare(`SELECT ${target.columns.map(qi).join(',')} FROM ${qi(table.key)}`).iterate()) {
        if (sample.length < SPOT_CHECK_ROWS) sample.push(row.id);
        batch.push(rowParams(ctx, shape, row));
        total += 1;
        if (batch.length < size) continue;
        await insertBatch(client, target, batch);
        batch = [];
    }
    await insertBatch(client, target, batch);
    ctx.log(`  ${table.key}: ${total} rows`);
    return verifyTable(client, table.key, total, sample);
}

type Junction = { name: string; label: string; sourceKey: string; targetKey: string };

/** The junction tables of the model's many relations. */
function junctionsOf(model: DataModel): Junction[] {
    const tables = physicalTables(model);
    const keyById = new Map(tables.map((t) => [t.id, t.key]));
    const keys = new Set(tables.map((t) => t.key));
    const out: Junction[] = [];
    for (const table of tables) {
        for (const field of table.fields || []) {
            if (!isManyRelation(field)) continue;
            const ref = String(field.relation?.table);
            const targetKey = keyById.get(ref) || (keys.has(ref) ? ref : null);
            if (targetKey) out.push({ name: junctionName(table.id, field.id), label: `${table.key}.${field.key}`, sourceKey: table.key, targetKey });
        }
    }
    return out;
}

async function copyJunction(ctx: CopyCtx, jn: Junction): Promise<JunctionCount> {
    const { db, client } = ctx;
    if (!db || !sqliteHasTable(db, jn.name)) return { ...(await verifyTable(client, jn.name, 0, [])), dangling: 0 };
    const [s, t] = [qi(JUNCTION_SOURCE), qi(JUNCTION_TARGET)];
    const all = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${qi(jn.name)}`).get()?.n) || 0;
    // Only links whose two rows exist: both ends are foreign keys that delete the link with the row.
    const live = db.prepare(
        `SELECT ${s} AS s, ${t} AS t FROM ${qi(jn.name)} `
        + `WHERE ${s} IN (SELECT ${qi('id')} FROM ${qi(jn.sourceKey)}) AND ${t} IN (SELECT ${qi('id')} FROM ${qi(jn.targetKey)})`,
    );
    const target: Insert = { table: jn.name, columns: [JUNCTION_SOURCE, JUNCTION_TARGET] };
    let batch: unknown[][] = [];
    let total = 0;
    for (const row of live.iterate()) {
        batch.push([String(row.s), String(row.t)]);
        total += 1;
        if (batch.length < BATCH_ROWS) continue;
        await insertBatch(client, target, batch);
        batch = [];
    }
    await insertBatch(client, target, batch);
    const dangling = all - total;
    if (dangling > 0) ctx.report.notes.push(`${dangling} links of "${jn.label}" pointed at a row that is gone and were left behind`);
    ctx.log(`  ${jn.label}: ${total} links`);
    return { ...(await verifyTable(client, jn.name, total, [])), sqliteRows: all, dangling };
}

/** Copy the links of every many relation; call it after every table is in. Keyed "<table>.<field>". */
export async function copyJunctions(ctx: CopyCtx): Promise<Record<string, JunctionCount>> {
    const out: Record<string, JunctionCount> = {};
    for (const jn of junctionsOf(ctx.model)) out[jn.label] = await copyJunction(ctx, jn);
    return out;
}

/** Copy pending attachment IDs from the SQLite snapshot into the new engine. */
export async function copyRetentionOutbox(client: Queryable, db: SqliteDb | null) {
    if (!db || !sqliteHasTable(db, '_retention_attachment_outbox')) return;
    await client.query(CREATE_OUTBOX);
    const insert = `INSERT INTO ${OUTBOX} (id) SELECT unnest($1::text[]) ON CONFLICT (id) DO NOTHING`;
    let ids: unknown[] = [];
    for (const row of db.prepare(`SELECT id FROM ${OUTBOX}`).iterate()) {
        ids.push(row.id);
        if (ids.length === 1000) {
            await client.query(insert, [ids]);
            ids = [];
        }
    }
    if (ids.length) await client.query(insert, [ids]);
}
