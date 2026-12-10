/**
 * Objects uploaded to storage in clear before files were sealed (./sealedObjects.mts): this seals them under the scope
 * they belong to, the same as a new upload (migrations/storage-object-seal-2026-12.js runs it from boot).
 *
 * WHAT IT WALKS. The tables that name storage keys, each with the scope its objects belong to:
 *
 *   studio_app_attachments       the app's files and assets         the app, `a`
 *   automation_generated_files   files a run produced               the run's project, else its owner
 *   automation_form_uploads      files a form visitor uploaded      the automation's project, else its owner
 *   conversation_files           files of chat messages             the person whose prefix the key is under, `ud`
 *   image_assets                 generated, uploaded, extracted     the person who owns the image, `ud`
 *
 * PER OBJECT. A ranged read of the first byte tells whether it is already sealed (the metadata marker); an object that
 * is not is read whole, sealed in memory and opened again to prove the round trip, written back sealed, and read back
 * through the normal reader: if that does not return the same bytes, the clear copy is written again and the object
 * is counted as failed. An object that is already an envelope of another kind (BFE2) is left alone. Objects larger than
 * STORAGE_SEAL_CONVERSION_MAX_MB (default 512, 0 = no limit) are skipped and counted; a zero-knowledge owner whose key
 * needs a session is skipped and counted as waiting; an object that no longer exists is not counted.
 *
 * Object storage that is configured but unreachable makes the run throw, so the boot entry runs again at the next start.
 * It reads from the data itself (the marker on the object), so a rerun picks up where the last stopped, and it holds
 * one object in memory at a time.
 */

import { createRequire } from 'node:module';
import type { Readable } from 'node:stream';
import { isScopeRefusal, type ScopeTarget } from '../../security/scopeSeal.mts';
import { PLAIN_LENGTH_META, SEALED_META, isSealedObject, sealedObjectCodec } from './sealedObjectPort.mts';
import { envNumber } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Metadata = Record<string, string>;
export interface Db {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
}
export interface Stored { stream: Readable; contentType: string; contentLength?: number; totalLength?: number; metadata: Metadata }
export interface Storage {
    ensureAvailable: () => Promise<boolean>;
    getStatus: () => { configured?: boolean };
    streamStoredFile: (key: string, opts?: { range?: { start: number; end: number } }) => Promise<Stored>;
    streamFile: (key: string) => Promise<{ stream: Readable }>;
    headFile: (key: string) => Promise<{ contentLength: number }>;
    uploadFile: (key: string, buffer: Buffer, contentType: string, metadata?: Metadata | null) => Promise<unknown>;
    uploadSealedFile: (key: string, buffer: Buffer, contentType: string, scope: ScopeTarget, metadata?: Metadata | null) => Promise<unknown>;
    buildStudioAppAttachmentKey: (ownerId: string, appId: string, sha256: string) => string;
}
export interface ConversionOut { converted: number; waiting: number; failed: number; skipped: number; remaining: number }
interface Target { key: string; scope: ScopeTarget }
interface Source { name: string; table: string; next: (db: Db, after: string[]) => Promise<{ cursor: string[]; targets: Array<Target | null> } | null> }

const BATCH = 200;
const ENVELOPE = Buffer.from('BFE2');

const defaultDb = (): Db => nodeRequire('../../db.js') as Db;
const defaultStorage = (): Storage => nodeRequire('../storageStore.js') as Storage;

async function readAll(stream: Readable): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const chunk of stream) parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts);
}

const isGone = (err: unknown): boolean => {
    const e = err as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } } | null;
    return e?.name === 'NoSuchKey' || e?.code === 'ENOENT' || e?.$metadata?.httpStatusCode === 404;
};

const userOfKey = (key: string): string | null => {
    const parts = key.split('/');
    return parts.length >= 4 && parts[0] === 'users' && parts[1] ? parts[1] : null;
};

/** Page through `sql` (a keyset query returning the cursor columns and what the targets need). */
function keyset(sql: string, cursorOf: (r: Row) => string[], targetOf: (r: Row) => Promise<Target | null> | Target | null): Source['next'] {
    return async (db, after) => {
        const rows = await db.getAll(sql, after);
        if (rows.length === 0) return null;
        const targets: Array<Target | null> = [];
        for (const r of rows) targets.push(await targetOf(r));
        return { cursor: cursorOf(rows[rows.length - 1] as Row), targets };
    };
}

const orgOf = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function sources(storage: Storage, db: Db): Source[] {
    const { scopeOfRun, scopeOfAutomation } = nodeRequire('../automationStore/runSeal.mts') as typeof import('../automationStore/runSeal.mts');
    const orgs = new Map<string, string | null>();
    const orgOfUser = async (userId: string): Promise<string | null> => {
        if (!orgs.has(userId)) orgs.set(userId, orgOf((await db.getOne('SELECT "organizationId" AS organization_id FROM users WHERE id = $1', [userId]))?.organization_id));
        return orgs.get(userId) ?? null;
    };
    const chatTarget = async (key: unknown): Promise<Target | null> => {
        const k = typeof key === 'string' ? key : '';
        const user = userOfKey(k);
        return user ? { key: k, scope: { type: 'ud', id: user, orgId: await orgOfUser(user) } } : null;
    };
    return [
        {
            name: 'app files', table: 'studio_app_attachments',
            next: keyset(
                `SELECT a.id, a.app_id, a.owner_user_id, a.sha256, s.organization_id FROM studio_app_attachments a
                   JOIN studio_apps s ON s.id = a.app_id WHERE a.id > $1 ORDER BY a.id LIMIT ${BATCH}`,
                (r) => [String(r.id)],
                (r) => (r.sha256 ? {
                    key: storage.buildStudioAppAttachmentKey(String(r.owner_user_id), String(r.app_id), String(r.sha256)),
                    scope: { type: 'a', id: String(r.app_id), orgId: orgOf(r.organization_id) },
                } : null)),
        },
        {
            name: 'generated files', table: 'automation_generated_files',
            next: keyset(
                `SELECT id, storage_key, run_id FROM automation_generated_files WHERE id > $1 ORDER BY id LIMIT ${BATCH}`,
                (r) => [String(r.id)],
                async (r) => {
                    try { return { key: String(r.storage_key), scope: await scopeOfRun(String(r.run_id), db.getOne) }; } catch (err) {
                        if (isScopeRefusal(err)) throw err;
                        return null; // the run is gone: nothing to seal under
                    }
                }),
        },
        {
            name: 'form uploads', table: 'automation_form_uploads',
            next: keyset(
                `SELECT u.id, u.storage_key, a.user_id, a.project_id, a.organization_id FROM automation_form_uploads u
                   JOIN automation_form_pages p ON p.id = u.form_page_id JOIN automations a ON a.id = p.automation_id
                  WHERE u.id > $1 ORDER BY u.id LIMIT ${BATCH}`,
                (r) => [String(r.id)],
                (r) => ({ key: String(r.storage_key), scope: scopeOfAutomation({ userId: String(r.user_id), projectId: orgOf(r.project_id), organizationId: orgOf(r.organization_id) }) })),
        },
        {
            name: 'chat files', table: 'conversation_files',
            next: keyset(
                `SELECT conversation_id, storage_key FROM conversation_files
                  WHERE (conversation_id, storage_key) > ($1, $2) ORDER BY conversation_id, storage_key LIMIT ${BATCH}`,
                (r) => [String(r.conversation_id), String(r.storage_key)],
                (r) => chatTarget(r.storage_key)),
        },
        {
            name: 'images', table: 'image_assets',
            next: keyset(
                `SELECT id, storage_key, user_id, organization_id FROM image_assets WHERE id > $1 ORDER BY id LIMIT ${BATCH}`,
                (r) => [String(r.id)],
                (r) => ({ key: String(r.storage_key), scope: { type: 'ud', id: String(r.user_id), orgId: orgOf(r.organization_id) } })),
        },
    ];
}

const FIRST_CURSOR: Record<string, string[]> = { 'conversation_files': ['', ''] };

type Outcome = 'converted' | 'already' | 'gone' | 'waiting' | 'skipped' | 'failed';

/** A ranged read of the first byte: 'gone', 'already' (sealed, or empty), or null when the object is to be sealed. */
async function probeOf(storage: Storage, key: string): Promise<Outcome | null> {
    let probe: Stored;
    try {
        probe = await storage.streamStoredFile(key, { range: { start: 0, end: 0 } });
    } catch (err) {
        if (isGone(err)) return 'gone';
        if ((err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 416) return 'already'; // an empty object
        throw err;
    }
    probe.stream.destroy();
    return isSealedObject(probe.metadata) ? 'already' : null;
}

async function sealOne(storage: Storage, { key, scope }: Target, maxBytes: number): Promise<Outcome> {
    const probed = await probeOf(storage, key);
    if (probed) return probed;
    const whole = await storage.streamStoredFile(key);
    const size = Number(whole.totalLength ?? whole.contentLength ?? 0);
    if (maxBytes > 0 && size > maxBytes) { whole.stream.destroy(); return 'skipped'; }
    const bytes = await readAll(whole.stream);
    if (bytes.length === 0 || bytes.subarray(0, 4).equals(ENVELOPE)) return 'already';
    const metadata: Metadata = { ...whole.metadata };
    delete metadata[SEALED_META];
    delete metadata[PLAIN_LENGTH_META];
    // The round trip is proven in memory before anything is written.
    const codec = sealedObjectCodec();
    const sealed = await codec.seal(scope, key, bytes);
    if (!(await codec.open(key, sealed)).equals(bytes)) return 'failed';
    // The object must still be what was read.
    if ((await storage.headFile(key)).contentLength !== bytes.length) return 'skipped';
    await storage.uploadSealedFile(key, bytes, whole.contentType, scope, metadata);
    const back = await readAll((await storage.streamFile(key)).stream);
    if (back.equals(bytes)) return 'converted';
    await storage.uploadFile(key, bytes, whole.contentType, metadata);
    return 'failed';
}

async function walk(source: Source, db: Db, storage: Storage, maxBytes: number, out: ConversionOut): Promise<void> {
    const present = await db.getOne(`SELECT to_regclass('${source.table}') IS NOT NULL AS present`);
    if (present?.present !== true) return;
    let after = FIRST_CURSOR[source.table] ?? [''];
    for (;;) {
        const page = await source.next(db, after).catch((err: unknown) => {
            if (isScopeRefusal(err)) { out.waiting += 1; return null; }
            throw err;
        });
        if (!page) return;
        for (const target of page.targets) {
            if (!target) continue;
            try {
                const result = await sealOne(storage, target, maxBytes);
                if (result === 'converted') out.converted += 1;
                else if (result === 'waiting') out.waiting += 1;
                else if (result === 'skipped') out.skipped += 1;
                else if (result === 'failed') out.failed += 1;
            } catch (err) {
                if (isScopeRefusal(err)) out.waiting += 1;
                else out.failed += 1;
            }
        }
        after = page.cursor;
    }
}

/** Seal every object the known tables name that is still in clear. */
export async function convertStorageObjects(
    { db = defaultDb(), storage = defaultStorage() }: { db?: Db; storage?: Storage } = {},
): Promise<ConversionOut> {
    const out: ConversionOut = { converted: 0, waiting: 0, failed: 0, skipped: 0, remaining: 0 };
    if (!(await storage.ensureAvailable())) {
        // No object storage configured: nothing was ever stored there. Configured but unreachable: try again at the next start.
        if (storage.getStatus().configured) throw new Error('object storage is unreachable');
        return out;
    }
    const maxBytes = envNumber('STORAGE_SEAL_CONVERSION_MAX_MB', 512, { min: 0 }) * 1024 * 1024;
    for (const source of sources(storage, db)) await walk(source, db, storage, maxBytes, out);
    out.remaining = out.waiting + out.failed + out.skipped;
    return out;
}
