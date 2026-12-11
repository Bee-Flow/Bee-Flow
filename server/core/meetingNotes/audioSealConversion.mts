/**
 * Meeting recordings stored before they were sealed (./sealedAudio.mts): the durable copy in object storage and the
 * copy in saved-recordings/ on this pod, still in clear. This seals them under the note's scope, the same as a new
 * recording (migrations/meeting-audio-seal-2026-12.js runs it from boot).
 *
 * A row is done once its copies are known to be sealed (`audio_sealed`); a row that is not marked is probed (the
 * first bytes of each copy), so a recording sealed when it was saved costs one small read and is never sealed twice.
 * The mark is written compare-and-set on the object key: a note whose recording was replaced in between is probed
 * again at the next run. A recording whose key the server cannot use now is skipped and counted as waiting; object
 * storage that is configured but unreachable leaves the row for the next run; any other failure counts as failed.
 *
 * One recording at a time, streamed through scratch files: a 500 MB recording is never held in memory.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { isChunkedSealed } from '../../security/chunkedSeal.mts';
import { isScopeRefusal } from '../../security/scopeSeal.mts';
import { audioScope, sealFileInPlace, sealFileTo } from './sealedAudio.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
}
export interface Storage {
    getStatus: () => { configured?: boolean };
    ensureAvailable: () => Promise<boolean>;
    streamFile: (key: string, opts?: { range?: { start: number; end: number } }) => Promise<{ stream: Readable; contentType?: string }>;
    uploadFileFromPath: (key: string, file: string, contentType: string) => Promise<unknown>;
}
export interface ConversionOut { converted: number; waiting: number; failed: number; remaining: number }

const BATCH = 50;
const PENDING = `audio_sealed = false AND (audio_storage_key IS NOT NULL OR COALESCE(audio_path, '') <> '')`;

const defaultDb = (): Db => nodeRequire('../../db.js') as Db;
const defaultStorage = (): Storage => nodeRequire('../../stores/storageStore.js') as Storage;

async function readAll(stream: Readable): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of stream) parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts);
}

const isGone = (err: unknown): boolean => {
    const e = err as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } } | null;
    return e?.name === 'NoSuchKey' || e?.code === 'ENOENT' || e?.$metadata?.httpStatusCode === 404;
};

class StorageWaits extends Error {}

/** Seal the durable copy when it is in clear. */
async function sealObject(storage: Storage, objectKey: string, scope: ReturnType<typeof audioScope>): Promise<boolean> {
    if (!(await storage.ensureAvailable())) {
        if (storage.getStatus().configured) throw new StorageWaits('object storage unreachable');
        return false;
    }
    let head: Buffer;
    try {
        head = await readAll((await storage.streamFile(objectKey, { range: { start: 0, end: 3 } })).stream);
    } catch (err) {
        if (isGone(err)) return false;
        throw err;
    }
    if (head.length < 4 || isChunkedSealed(head)) return false;
    const dir = path.join(os.tmpdir(), 'beeflow-audio');
    await fs.promises.mkdir(dir, { recursive: true });
    const clear = path.join(dir, `convert-${randomUUID()}`);
    const sealed = `${clear}.sealed`;
    try {
        const { stream, contentType } = await storage.streamFile(objectKey);
        await pipeline(stream, fs.createWriteStream(clear, { mode: 0o600 }));
        await sealFileTo(clear, sealed, scope, path.basename(objectKey));
        await storage.uploadFileFromPath(objectKey, sealed, contentType || 'application/octet-stream');
        return true;
    } finally {
        await fs.promises.unlink(clear).catch(() => {});
        await fs.promises.unlink(sealed).catch(() => {});
    }
}

/** Seal the copy on this pod's disk when it is there and in clear. */
async function sealLocal(file: string, scope: ReturnType<typeof audioScope>): Promise<boolean> {
    try {
        await fs.promises.access(file);
    } catch {
        return false;
    }
    return sealFileInPlace(file, scope);
}

/** Seal both copies of one note's recording, then mark the row. */
async function convertRow(db: Db, storage: Storage, r: Row, out: ConversionOut): Promise<void> {
    const objectKey = (r.audio_storage_key as string | null) || null;
    const localPath = (r.audio_path as string | null) || '';
    try {
        const scope = audioScope({ orgId: r.organization_id as string | null, userId: r.user_id as string | null });
        const object = objectKey ? await sealObject(storage, objectKey, scope) : false;
        const local = localPath ? await sealLocal(localPath, scope) : false;
        await db.run(
            `UPDATE transcriptions SET audio_sealed = true WHERE id = $1 AND audio_storage_key IS NOT DISTINCT FROM $2`,
            [r.id, objectKey]);
        if (object || local) out.converted += 1;
    } catch (err) {
        if (err instanceof StorageWaits || isScopeRefusal(err)) out.waiting += 1;
        else out.failed += 1;
    }
}

/** Seal the recordings still in clear. */
export async function convertMeetingAudio({ db = defaultDb(), storage = defaultStorage() }: { db?: Db; storage?: Storage } = {}): Promise<ConversionOut> {
    const out: ConversionOut = { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    let after = '';
    for (;;) {
        const rows = await db.getAll(
            `SELECT id, user_id, organization_id, audio_path, audio_storage_key FROM transcriptions
              WHERE ${PENDING} AND id > $1 ORDER BY id LIMIT ${BATCH}`, [after]);
        for (const r of rows) await convertRow(db, storage, r, out);
        if (rows.length < BATCH) break;
        after = String((rows[rows.length - 1] as Row).id);
    }
    out.remaining = await remainingMeetingAudio(db);
    return out;
}

/** Notes whose recording is not yet known to be sealed. */
export async function remainingMeetingAudio(db: Db = defaultDb()): Promise<number> {
    const row = await db.getOne(`SELECT COUNT(*)::int AS n FROM transcriptions WHERE ${PENDING}`);
    return Number(row?.n) || 0;
}
