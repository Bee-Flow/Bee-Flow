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

/** The apps that are not on Postgres yet, oldest first; `onlyNew` leaves out the ones an earlier try failed on. */
export async function listAppsToMove({ onlyNew = false }: { onlyNew?: boolean } = {}): Promise<AppRow[]> {
    const rows = await database().getAll(
        `SELECT id, user_id, name, engine, db_size FROM studio_apps
         WHERE engine <> 'pg'${onlyNew ? ' AND engine_migration_error IS NULL' : ''}
         ORDER BY created_at ASC`,
    );
    return rows as AppRow[];
}

/** Keep why an app could not be moved on its row (cleared when a later try moves it). */
export async function recordMoveFailure(app: Pick<AppRow, 'id'>, message: string): Promise<void> {
    await database().run(
        `UPDATE studio_apps SET engine_migration_error = $2 WHERE id = $1 AND engine <> 'pg'`,
        [app.id, String(message).slice(0, MAX_ERROR_LENGTH)],
    );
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
