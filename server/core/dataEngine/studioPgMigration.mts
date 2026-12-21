/**
 * Move an App Studio app off its SQLite file and into its own Postgres schema (app_<appId>).
 *
 * Postgres is the engine App Studio runs on; an app that still has its rows in a SQLite file in
 * object storage is moved here, at server start (boot/startupStudioEngine.mts) or by hand
 * (scripts/migrateStudioAppsToPg.js). The file is one whole database that one process writes,
 * so a second server replica writing the same app lost changes; a Postgres schema has neither
 * limit.
 *
 * WHAT MAKES THE MOVE SAFE
 *   - One Postgres transaction per app. Tables, rows and the switch of studio_apps.engine
 *     commit together or not at all; a failure leaves the app on SQLite, untouched, with the
 *     reason (per field, studioPgMoveProblems.mts) on its row.
 *   - The model moves as it is. A stored computed field Postgres refuses fails the app's move;
 *     it never becomes a plain field on the way.
 *   - The file is downloaded to a temp file of its own BEFORE the transaction, so a slow object
 *     store never holds a transaction open.
 *   - Under an advisory lock per app the row is read again FOR UPDATE: a second mover that waited
 *     for the lock finds the app moved and leaves it. The row lock also holds back the flush of a
 *     server that still runs SQLite.
 *   - The file must be the one the row names: sha256(file) equals studio_apps.db_sha256 (read
 *     once more when it does not, for a flush that was landing). A file older than the last
 *     flush is refused, not moved.
 *   - The switch sets db_sha256 to MIGRATED_SHA. A server that still has the app open in SQLite
 *     then fails the compare-and-set of its next flush and refuses further writes, instead of
 *     writing into a file nobody reads any more.
 *   - Row counts are compared per table and per junction table before the commit.
 *   - The SQLite file stays in object storage as the backup of the moment of the move; deleting
 *     the app deletes it.
 *
 * The schema: studioPgMigrationSchema.mts. The rows: studioPgMigrationCopy.mts. One value:
 * studioPgMigrationValues.mts. Object storage and the database: studioPgMigrationIo.mts.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';

import { envInt } from '../../utils/envNumber.mts';
import { copyTable, copyJunctions } from './studioPgMigrationCopy.mts';
import { OUTBOX, CREATE_OUTBOX } from '../../stores/lib/retentionAttachmentOutbox.mts';
import type { CopyReport, DanglingRelation, JunctionCount, SqliteDb, TableCount, ValueProblem } from './studioPgMigrationCopy.mts';
import { createSchemaObjects, foreignKeyStatements, physicalTables, qi } from './studioPgMigrationSchema.mts';
import type { DataModel, ModelTable, Queryable } from './studioPgMigrationSchema.mts';
import { MoveRefusedError, problemOf } from './studioPgMoveProblems.mts';
import { triggerFunction, triggerName } from './dataModel/storedComputedTrigger.mts';

const nodeRequire = createRequire(import.meta.url);
const telemetryLog = nodeRequire('../../telemetry/log') as { debug(...args: unknown[]): void };

/** What db_sha256 holds once an app has moved: no SQLite file hashes to it, so a late flush is refused. */
export const MIGRATED_SHA = 'migrated:pg';

/** The statement time limit inside a move (the pool's 30 s is for requests); 0 = none. */
export const STATEMENT_TIMEOUT_ENV = 'STUDIO_APP_MIGRATION_STATEMENT_TIMEOUT_MS';
export const DEFAULT_STATEMENT_TIMEOUT_MS = 10 * 60_000;
/** How long a flush that was landing gets before the file is read once more. */
const REREAD_DELAY_MS = 1500;

export type AppRow = { id: string; user_id: string; name?: string | null; engine?: string | null; db_size?: number | string | null; db_sha256?: string | null };
export type Blob = { path: string; sha256: string };

export type MigrationResult = {
    id: string;
    name: string | null;
    status: 'migrated' | 'skipped' | 'dry-run-ok';
    reason?: string;
    tables: Record<string, TableCount>;
    junctions: Record<string, JunctionCount>;
    coercionFallbacks: ValueProblem[];
    coercionCount: number;
    danglingRelations: DanglingRelation[];
    notes: string[];
};

export type MigrateDeps = {
    client: Queryable;
    /** Download the app's SQLite file to a temp file of its own; null when the app has none. */
    streamBlob(ownerId: string, appId: string): Promise<Blob | string | null>;
    openSqlite(file: string): SqliteDb;
    /** The app's data model with its version as `modelVersion`; the default reads it under a row lock. */
    loadModel?(appId: string, ownerId: string, client: Queryable): Promise<(DataModel & { modelVersion?: number }) | null>;
    log?(line: string): void;
    sleep?(ms: number): Promise<void>;
};

export type MigrateOpts = {
    dryRun?: boolean;
    /** The file as downloaded before the transaction (null: the app has none). Left out: it is downloaded here. */
    blob?: Blob | null;
    /** Move the file that is there even when it is not the one the row names (an operator's decision). */
    ignoreSha?: boolean;
    /**
     * Runs in the same transaction once the app has moved, before the caller commits (a save
     * that moves the app stores its model here). Not run when the app was skipped.
     */
    afterMove?(client: Queryable, result: MigrationResult): Promise<void>;
};

type Work = { deps: MigrateDeps; client: Queryable; appId: string; ownerId: string; result: MigrationResult; files: string[] };

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function sha256OfFile(file: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

async function fetchBlob(w: Work): Promise<Blob | null> {
    const got = await w.deps.streamBlob(w.ownerId, w.appId);
    if (!got) return null;
    const blob = typeof got === 'string' ? { path: got, sha256: await sha256OfFile(got) } : got;
    w.files.push(blob.path);
    return blob;
}

/** Is this the file the row names? No file is right only for an app that never had one. */
function blobProblem(blob: Blob | null, row: AppRow): string | null {
    const named = String(row.db_sha256 || '');
    if (!blob) {
        if (!named && !(Number(row.db_size) > 0)) return null;
        return `metadata says this app has a ${Number(row.db_size) || 0}-byte database but the blob could not be read; `
            + 'refusing to migrate an app to an empty schema (is object storage reachable?)';
    }
    // A row that never recorded a flush names nothing to compare with: the file is what SQLite would open.
    if (!named || blob.sha256 === named) return null;
    return 'the SQLite file in object storage is not the one the app row names (sha256 differs): '
        + 'a server that still runs the SQLite engine may be writing this app, or its last save did not complete';
}

/** The app's SQLite file, checked against the locked row; read once more when it is not the one the row names. */
async function sourceBlob(w: Work, row: AppRow, opts: MigrateOpts): Promise<Blob | null> {
    let blob: Blob | null;
    if (opts.blob === undefined) blob = await fetchBlob(w);
    else {
        blob = opts.blob;
        if (blob) w.files.push(blob.path);
    }
    if (!blobProblem(blob, row)) return blob;
    if (opts.ignoreSha && blob) {
        w.result.notes.push('the SQLite file was not the one the app row names; moved as it is on request');
        return blob;
    }
    await (w.deps.sleep || defaultSleep)(REREAD_DELAY_MS);
    blob = await fetchBlob(w);
    const problem = blobProblem(blob, row);
    if (problem) throw new Error(problem);
    return blob;
}

/** Take the per-app lock, lift the request time limits for this transaction, and read the row again under a row lock. */
async function lockApp(client: Queryable, appId: string): Promise<AppRow | null> {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`studio-app-migrate:${appId}`]);
    const limit = envInt(STATEMENT_TIMEOUT_ENV, DEFAULT_STATEMENT_TIMEOUT_MS, { min: 0 });
    await client.query(`SET LOCAL statement_timeout = ${Math.floor(limit)}`);
    await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
    const res = await client.query('SELECT id, user_id, name, engine, db_size, db_sha256 FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
    return (res.rows[0] as AppRow | undefined) || null;
}

type Loaded = { model: DataModel; version: number };

/** The model as stored, locked against a save until the move commits. */
async function loadModelLocked(w: Work): Promise<Loaded | null> {
    if (w.deps.loadModel) {
        const given = await w.deps.loadModel(w.appId, w.ownerId, w.client);
        if (!given) return null;
        const { modelVersion, ...model } = given;
        return { model, version: Number(modelVersion) || 0 };
    }
    const res = await w.client.query(
        'SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1 AND owner_user_id = $2 FOR UPDATE', [w.appId, w.ownerId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const model = typeof row.model === 'string' ? JSON.parse(row.model) : row.model;
    return { model: model && typeof model === 'object' ? model : {}, version: parseInt(row.model_version, 10) || 0 };
}

/** The schema must be new: tables left from another life of the app would take the rows of this one. */
async function createEmptySchema(client: Queryable, schema: string): Promise<void> {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${qi(schema)}`);
    const present = await client.query('SELECT 1 FROM pg_tables WHERE schemaname = $1 LIMIT 1', [schema]);
    if (present.rows.length) throw new Error(`the Postgres schema "${schema}" already holds tables; the app is not moved over them`);
    await client.query(`SET LOCAL search_path = ${qi(schema)}, pg_temp`);
}

/** The stored computed field of `table` whose assignment in the table's trigger failed, from the error's site. */
function triggerFieldOf(err: unknown, table: ModelTable): { key: string; id: string } | undefined {
    const site = (err && typeof err === 'object') ? (err as { computedTrigger?: { fn?: unknown; line?: unknown } | null }).computedTrigger : null;
    if (!site || site.fn !== triggerName(String(table.id))) return undefined;
    const at = triggerFunction(table as Parameters<typeof triggerFunction>[0])?.lines.find((l) => l.line === site.line);
    return at ? { key: at.fieldKey, id: at.fieldId } : undefined;
}

/**
 * A table whose rows Postgres refused: the move fails with the table named (and the field, when
 * the database names the column), and the message as the copy wrote it.
 */
function copyRefused(err: unknown, table: ModelTable): unknown {
    if (err instanceof MoveRefusedError) return err;
    const column = (err && typeof err === 'object') ? (err as { column?: unknown }).column : undefined;
    const byColumn = typeof column === 'string' ? (table.fields || []).find((f) => f.key === column) : undefined;
    const computed = byColumn ? undefined : triggerFieldOf(err, table);
    const field = byColumn || computed;
    const problem = problemOf(err, { table: table.key, tableId: table.id, field: field ? field.key : null, fieldId: field ? field.id : null });
    if (computed) problem.reason = expressionFailed(table.key, computed.key, err);
    return new MoveRefusedError([problem], { message: err instanceof Error ? err.message : String(err), cause: err });
}

/** What a value error in an expression is, by SQLSTATE (never the database's text: it quotes the value). */
const VALUE_ERRORS: Record<string, string> = {
    '22P02': 'invalid input for a number', '22003': 'a number out of range', '22012': 'division by zero',
    '22007': 'invalid input for a date', '22008': 'a date out of range', '22001': 'a text too long',
};

/** A stored computed field's expression failed while the trigger recomputed a row: name the expression, not the value. */
function expressionFailed(table: string, field: string, err: unknown): string {
    const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; rowId?: unknown };
    const what = VALUE_ERRORS[String(e.code)] || `SQLSTATE ${String(e.code || 'unknown')}`;
    const row = typeof e.rowId === 'string' ? ` for row ${e.rowId}` : ' for a row';
    return `The expression of ${table}.${field} fails${row}: ${what}. Change the expression so it gives a value for that row.`;
}

/** Tables, rows, links and foreign keys, in the app's schema, exactly as the model says. */
async function moveData(w: Work, loaded: Loaded, db: SqliteDb | null): Promise<void> {
    const { client, result } = w;
    await createSchemaObjects(client, loaded.model);
    const report: CopyReport = { coercionFallbacks: result.coercionFallbacks, coercionCount: 0, danglingRelations: result.danglingRelations, notes: result.notes };
    const ctx = { client, db, model: loaded.model, report, log: w.deps.log || (() => {}) };
    for (const table of physicalTables(loaded.model)) {
        try {
            result.tables[table.key] = await copyTable(ctx, table);
        } catch (e) {
            throw copyRefused(e, table);
        }
    }
    result.junctions = await copyJunctions(ctx);
    result.coercionCount = report.coercionCount;
    for (const sql of foreignKeyStatements(loaded.model)) await client.query(sql);
}

/** Copy pending attachment IDs from the SQLite snapshot into the new engine. */
async function copyRetentionOutbox(client: Queryable, db: SqliteDb | null) {
    if (!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_retention_attachment_outbox'").get()) return;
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

/** The schema stamp every engine keeps: which model version the tables are at. */
async function stampSchema(client: Queryable, version: number): Promise<void> {
    await client.query(`CREATE TABLE IF NOT EXISTS ${qi('_meta')} (key text PRIMARY KEY, value text)`);
    await client.query(
        `INSERT INTO ${qi('_meta')} (key, value) VALUES ('schema_stamp', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [String(version)],
    );
}

/**
 * Everything cached about the app's rows was computed by SQLite (week labels, 0/1 for yes/no):
 * the stored results go, every table's data version moves on, and the row counts are the ones
 * just counted.
 */
async function refreshDataMeta(w: Work): Promise<void> {
    const { client, appId, ownerId, result } = w;
    await client.query('DELETE FROM studio_app_dataset_cache WHERE dataset_id IN (SELECT id FROM studio_app_datasets WHERE app_id = $1)', [appId]);
    const res = await client.query('SELECT 1 FROM studio_app_data_meta WHERE app_id = $1 AND owner_user_id = $2', [appId, ownerId]);
    if (!res.rows[0]) return;
    // Per table one row in studio_app_table_stats (stores/studioAppData/rowCounts.js).
    await client.query(
        `UPDATE studio_app_table_stats SET data_version = data_version + 1, updated_at = NOW()
          WHERE app_id = $1 AND data_version > 0`, [appId],
    );
    const keys = Object.keys(result.tables);
    if (!keys.length) return;
    await client.query(
        `INSERT INTO studio_app_table_stats (app_id, table_key, data_version, row_count)
         SELECT $1, k, 1, n FROM unnest($2::text[], $3::bigint[]) AS u(k, n)
         ON CONFLICT (app_id, table_key) DO UPDATE SET row_count = EXCLUDED.row_count, updated_at = NOW(),
            data_version = CASE WHEN studio_app_table_stats.data_version > 0 THEN studio_app_table_stats.data_version ELSE 1 END`,
        [appId, keys, keys.map((k) => result.tables[k].pgRows)],
    );
}

/** The switch, in the same transaction as the rows. */
async function flipEngine(w: Work): Promise<void> {
    await w.client.query('SET LOCAL search_path = DEFAULT');
    await refreshDataMeta(w);
    await w.client.query(
        `UPDATE studio_apps SET engine = 'pg', db_sha256 = $2, engine_migration_error = NULL, engine_migration_problems = NULL,
         engine_migration_model_version = NULL, engine_migrated_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [w.appId, MIGRATED_SHA],
    );
}

async function moveLocked(w: Work, row: AppRow, opts: MigrateOpts): Promise<void> {
    const loaded = await loadModelLocked(w);
    const schema = `app_${w.appId}`;
    const hasTables = !!loaded && physicalTables(loaded.model).length > 0;
    const blob = hasTables || Number(row.db_size) > 0 || row.db_sha256
        ? await sourceBlob(w, row, opts)
        : null;
    await createEmptySchema(w.client, schema);
    const db = blob ? w.deps.openSqlite(blob.path) : null;
    try {
        if (hasTables) await moveData(w, loaded, db);
        else w.result.reason = 'no tables to copy';
        await copyRetentionOutbox(w.client, db);
        if (loaded) await stampSchema(w.client, loaded.version);
        await flipEngine(w);
    } finally {
        if (db) { try { db.close(); } catch (err) { telemetryLog.debug('studio pg migration: sqlite close', err); } }
    }
}

/**
 * Move ONE app on `deps.client`, inside a transaction the CALLER owns (COMMIT keeps the move,
 * ROLLBACK leaves the app on SQLite as it was). Throws when the app cannot be moved. The temp
 * files of the app's SQLite database are removed here, `opts.blob` included.
 */
export async function migrateOneInTx(deps: MigrateDeps, appRow: AppRow, opts: MigrateOpts = {}): Promise<MigrationResult> {
    const result: MigrationResult = {
        id: appRow.id, name: appRow.name || null, status: 'migrated',
        tables: {}, junctions: {}, coercionFallbacks: [], coercionCount: 0, danglingRelations: [], notes: [],
    };
    const w: Work = { deps, client: deps.client, appId: appRow.id, ownerId: appRow.user_id, result, files: opts.blob ? [opts.blob.path] : [] };
    try {
        // A second mover (two replicas starting at once) waits here, then reads what the first one did.
        const row = await lockApp(deps.client, appRow.id);
        if (!row || row.engine === 'pg') {
            result.status = 'skipped';
            result.reason = row ? 'already on the pg engine' : 'the app no longer exists';
            return result;
        }
        w.ownerId = row.user_id;
        await moveLocked(w, row, opts);
        if (opts.afterMove) await opts.afterMove(deps.client, result);
        if (opts.dryRun) result.status = 'dry-run-ok';
        return result;
    } finally {
        for (const file of new Set(w.files)) await fsp.rm(file, { force: true }).catch((err) => telemetryLog.debug('studio pg migration: temp file', err));
    }
}

export type MigrationIo = {
    getClient(): Promise<Queryable & { release(): void }>;
    streamBlob: MigrateDeps['streamBlob'];
    openSqlite: MigrateDeps['openSqlite'];
    loadModel?: MigrateDeps['loadModel'];
    log?: MigrateDeps['log'];
    sleep?: MigrateDeps['sleep'];
};

/**
 * Move one app, start to end: download its file, then one transaction on a client of its own.
 * A dry run does everything and rolls back. Throws when the app could not be moved (the
 * transaction is rolled back and the app is as it was).
 */
export async function migrateStudioApp(io: MigrationIo, appRow: AppRow, opts: Pick<MigrateOpts, 'dryRun' | 'ignoreSha' | 'afterMove'> = {}): Promise<MigrationResult> {
    // Not even a download for an app the row read already shows moved (its backup stays in
    // object storage); migrateOneInTx checks again under the lock for a move made since.
    if (appRow.engine === 'pg') {
        return {
            id: appRow.id, name: appRow.name || null, status: 'skipped', reason: 'already on the pg engine',
            tables: {}, junctions: {}, coercionFallbacks: [], coercionCount: 0, danglingRelations: [], notes: [],
        };
    }
    const got = await io.streamBlob(appRow.user_id, appRow.id);
    const blob = typeof got === 'string' ? { path: got, sha256: await sha256OfFile(got) } : got;
    let client: (Queryable & { release(): void }) | null = null;
    // Until migrateOneInTx has the file, removing it is this function's job.
    let handedOver = false;
    try {
        client = await io.getClient();
        await client.query('BEGIN');
        const deps: MigrateDeps = { client, streamBlob: io.streamBlob, openSqlite: io.openSqlite, loadModel: io.loadModel, log: io.log, sleep: io.sleep };
        handedOver = true;
        const result = await migrateOneInTx(deps, appRow, { ...opts, blob });
        await client.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
        return result;
    } catch (e) {
        if (client) await client.query('ROLLBACK').catch((err) => telemetryLog.debug('studio pg migration: rollback', err));
        throw e;
    } finally {
        if (blob && !handedOver) await fsp.rm(blob.path, { force: true }).catch((err) => telemetryLog.debug('studio pg migration: temp file', err));
        if (client) client.release();
    }
}
