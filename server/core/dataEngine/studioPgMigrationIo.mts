/**
 * Moving an App Studio app from SQLite to Postgres: the real object storage and database behind
 * studioPgMigration.mts (a test hands in its own).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createRequire } from 'node:module';

import type { AppRow, Blob, MigrationIo } from './studioPgMigration.mts';
import type { SqliteDb } from './studioPgMigrationCopy.mts';
import { MAX_PROBLEMS, parseProblems } from './studioPgMoveProblems.mts';
import type { MoveProblem } from './studioPgMoveProblems.mts';

const nodeRequire = createRequire(import.meta.url);

type StorageStore = {
    init(): Promise<unknown>;
    isAvailable(): boolean;
    buildStudioAppKey(ownerId: string, appId: string): string;
    streamFile(key: string): Promise<{ stream: NodeJS.ReadableStream }>;
};
type Db = {
    getAll(sql: string, params?: unknown[]): Promise<Array<Record<string, any>>>;
    run(sql: string, params?: unknown[]): Promise<unknown>;
    getClient(): ReturnType<MigrationIo['getClient']>;
};

const storage = (): StorageStore => nodeRequire('../../stores/storageStore') as StorageStore;
const database = (): Db => nodeRequire('../../db') as Db;

/** The longest failure reason kept on an app row. */
const MAX_ERROR_LENGTH = 1000;

const isMissing = (err: { name?: string; $metadata?: { httpStatusCode?: number } } | null): boolean =>
    !!err && (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404);

/**
 * The app's SQLite file, streamed to a temp file of its own (two movers on one host never share
 * one) and hashed on the way. Null when the app has no file. Object storage that cannot be
 * reached throws: "could not read it" must never pass for "there is none".
 */
export async function downloadAppBlob(ownerId: string, appId: string): Promise<Blob | null> {
    const store = storage();
    // In the server this happened at start; the CLI is a process of its own.
    if (!store.isAvailable()) await store.init().catch(() => false);
    if (!store.isAvailable()) throw new Error('object storage is not reachable, so the app\'s SQLite database cannot be read');
    let source: NodeJS.ReadableStream;
    try {
        source = (await store.streamFile(store.buildStudioAppKey(ownerId, appId))).stream;
    } catch (err) {
        if (isMissing(err as { name?: string })) return null;
        throw err;
    }
    const target = path.join(os.tmpdir(), `beeflow-migrate-${appId}-${crypto.randomUUID()}.db`);
    const hash = crypto.createHash('sha256');
    const hashing = new Transform({
        transform(chunk, _encoding, done) {
            hash.update(chunk);
            done(null, chunk);
        },
    });
    try {
        await pipeline(source, hashing, fs.createWriteStream(target));
    } catch (err) {
        await fsp.rm(target, { force: true });
        if (isMissing(err as { name?: string })) return null;
        throw err;
    }
    return { path: target, sha256: hash.digest('hex') };
}

/** Open a downloaded SQLite file to read it. */
export function openSqliteFile(file: string): SqliteDb {
    let Database: new (file: string, opts: { readonly: boolean; fileMustExist: boolean }) => SqliteDb;
    try {
        Database = nodeRequire('better-sqlite3');
    } catch (e) {
        throw new Error(`better-sqlite3 is required to read the SQLite database but could not be loaded: ${(e as Error).message}`);
    }
    return new Database(file, { readonly: true, fileMustExist: true });
}

/** The data model version of the app as stored; compared with the version a failure was recorded at. */
const MODEL_VERSION_OF_APP = '(SELECT m.model_version FROM studio_app_data_meta m WHERE m.app_id = studio_apps.id)';

/**
 * The apps that are not on Postgres yet, oldest first. `onlyNew` leaves out the ones an earlier
 * try failed on, except those whose data model changed since that failure was recorded: the
 * change may be the fix, so they are tried again without waiting for a restart.
 */
export async function listAppsToMove({ onlyNew = false }: { onlyNew?: boolean } = {}, db: Pick<Db, 'getAll'> = database()): Promise<AppRow[]> {
    const retry = `(engine_migration_error IS NULL OR engine_migration_model_version IS DISTINCT FROM ${MODEL_VERSION_OF_APP})`;
    const rows = await db.getAll(
        `SELECT id, user_id, name, engine, db_size FROM studio_apps
         WHERE engine <> 'pg'${onlyNew ? ` AND ${retry}` : ''}
         ORDER BY created_at ASC`,
    );
    return rows as AppRow[];
}

/**
 * Keep why an app could not be moved on its row (cleared when a later try moves it): the message,
 * the problems per field, and the model version they are about.
 */
export async function recordMoveFailure(app: Pick<AppRow, 'id'>, message: string, problems: MoveProblem[] = [], db: Pick<Db, 'run'> = database()): Promise<void> {
    await db.run(
        `UPDATE studio_apps SET engine_migration_error = $2, engine_migration_problems = $3::jsonb,
                engine_migration_model_version = ${MODEL_VERSION_OF_APP}
         WHERE id = $1 AND engine <> 'pg'`,
        [app.id, String(message).slice(0, MAX_ERROR_LENGTH), JSON.stringify(problems.slice(0, MAX_PROBLEMS))],
    );
}

/** Where an app's data is, for its owner: the engine, and why the move to Postgres failed. */
export type EngineState = { engine: string; error: string | null; problems: MoveProblem[]; migratedAt: string | null };

/** The engine state of one app, or null when there is no such app. */
export async function readEngineState(appId: string, db: Pick<Db, 'getAll'> = database()): Promise<EngineState | null> {
    const rows = await db.getAll(
        'SELECT engine, engine_migration_error, engine_migration_problems, engine_migrated_at FROM studio_apps WHERE id = $1', [appId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
        engine: row.engine === 'pg' ? 'pg' : 'sqlite',
        error: typeof row.engine_migration_error === 'string' ? row.engine_migration_error : null,
        problems: parseProblems(row.engine_migration_problems),
        migratedAt: row.engine_migrated_at ? new Date(row.engine_migrated_at).toISOString() : null,
    };
}

/** The apps of `appIds` that are not on Postgres and whose move failed (for the owner's attention list). */
export async function failedMoves(appIds: string[], db: Pick<Db, 'getAll'> = database()): Promise<Array<{ id: string; problems: MoveProblem[] }>> {
    if (!appIds.length) return [];
    const rows = await db.getAll(
        `SELECT id, engine_migration_problems FROM studio_apps
         WHERE id = ANY($1::text[]) AND engine <> 'pg' AND engine_migration_error IS NOT NULL`, [appIds],
    );
    return rows.map((r) => ({ id: String(r.id), problems: parseProblems(r.engine_migration_problems) }));
}

/** The real seams of migrateStudioApp. */
export function realMigrationIo(log?: (line: string) => void): MigrationIo {
    return {
        getClient: () => database().getClient(),
        streamBlob: downloadAppBlob,
        openSqlite: openSqliteFile,
        log,
    };
}
