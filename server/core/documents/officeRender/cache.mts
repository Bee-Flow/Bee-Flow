/**
 * Converted previews in object storage, under the owner's own prefix:
 *
 *   users/<owner>/previews/<sha256 of the file bytes>-<converter version>.pdf
 *
 * One PDF per distinct file and converter version: two versions of a file with the same bytes share it, and a
 * new converter (other LibreOffice build or export options) writes new ones instead of serving old ones. Every
 * replica checks this cache before it converts, so a file another replica already converted is not converted
 * again. The PDF is served only from its owner's prefix, like the file itself.
 *
 * Retention: `start()` (called from boot/startupPrunes.js) sweeps previews older than OFFICE_PREVIEW_TTL_DAYS
 * once a day; a swept preview is made again on its next view.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type Log = { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
const log = (): Log => nodeRequire('../../../telemetry/log.js') as Log;

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEWS = 'previews/';

export interface PreviewStorage {
    isAvailable(): boolean;
    streamFile(key: string): Promise<{ stream: AsyncIterable<Buffer | Uint8Array | string> }>;
    uploadFile(key: string, buffer: Buffer, contentType: string): Promise<unknown>;
    deleteFile(key: string): Promise<unknown>;
    listChildPrefixes(prefix: string): Promise<string[]>;
    listDated(prefix: string): Promise<Array<{ key: string; lastModified: Date }>>;
}

const isPlainSegment = (s: string): boolean => s.length > 0 && s.length <= 128 && s !== '.' && s !== '..'
    && [...s].every((c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_' || c === '.');

/** True for `users/<id>/`: the only shape a preview owner may have. */
export function isOwnerPrefix(prefix: unknown): prefix is string {
    if (typeof prefix !== 'string' || !prefix.startsWith('users/') || !prefix.endsWith('/')) return false;
    const parts = prefix.slice(0, -1).split('/');
    return parts.length === 2 && isPlainSegment(parts[1]);
}

const isHex64 = (s: string): boolean => s.length === 64 && [...s].every((c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));

/** The storage key of a preview. Throws on an owner prefix or hash of another shape. */
export function previewKey(ownerPrefix: string, sha256: string, version: string): string {
    if (!isOwnerPrefix(ownerPrefix)) throw new Error('office preview: the owner prefix must be users/<id>/');
    if (!isHex64(sha256)) throw new Error('office preview: the file hash must be a sha256 in hex');
    if (!version || !isPlainSegment(version)) throw new Error('office preview: invalid converter version');
    return `${ownerPrefix}${PREVIEWS}${sha256}-${version}.pdf`;
}

async function collect(stream: AsyncIterable<Buffer | Uint8Array | string>): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(typeof c === 'string' ? Buffer.from(c) : Buffer.from(c));
    return Buffer.concat(chunks);
}

export interface PreviewCache {
    read(key: string): Promise<Buffer | null>;
    write(key: string, pdf: Buffer): Promise<void>;
}

export function createPreviewCache(storage: PreviewStorage): PreviewCache {
    return {
        async read(key) {
            try {
                return await collect((await storage.streamFile(key)).stream);
            } catch (err) {
                const name = (err as { name?: string }).name;
                if (name !== 'NoSuchKey' && name !== 'NotFound') log().warn('[OfficePreview] reading a cached preview failed:', (err as Error).message);
                return null;
            }
        },
        async write(key, pdf) {
            await storage.uploadFile(key, pdf, 'application/pdf');
        },
    };
}

/** Delete previews last written before `ttlDays` ago, owner by owner. Returns how many went. */
export async function sweepExpiredPreviews(storage: PreviewStorage, ttlDays: number, now: number = Date.now()): Promise<number> {
    if (ttlDays <= 0 || !storage.isAvailable()) return 0;
    const cutoff = now - ttlDays * DAY_MS;
    let removed = 0;
    for (const owner of await storage.listChildPrefixes('users/')) {
        if (!isOwnerPrefix(owner)) continue;
        for (const { key, lastModified } of await storage.listDated(`${owner}${PREVIEWS}`)) {
            if (!key.endsWith('.pdf') || lastModified.getTime() >= cutoff) continue;
            await storage.deleteFile(key);
            removed += 1;
        }
    }
    return removed;
}

/** The daily sweep. Deleting a missing object is harmless, so several replicas may run it. */
export function start(): void {
    const run = async (): Promise<void> => {
        try {
            const { officePreviewLimits } = nodeRequire('./limits.mts') as typeof import('./limits.mts');
            const storage = nodeRequire('../../../stores/storageStore.js') as PreviewStorage;
            const n = await sweepExpiredPreviews(storage, officePreviewLimits().ttlDays);
            if (n > 0) log().info(`[OfficePreview] swept ${n} expired preview${n === 1 ? '' : 's'}`);
        } catch (err) {
            log().warn('[OfficePreview] preview sweep failed:', (err as Error).message);
        }
    };
    setTimeout(run, 180_000).unref();
    setInterval(run, DAY_MS).unref();
}
