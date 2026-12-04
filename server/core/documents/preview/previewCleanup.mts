/**
 * Removing the converted previews of files that are gone (core/documents/officeRender/cache.mts keeps them under
 * `users/<owner>/previews/<sha-256 of the bytes>-<converter version>.pdf`): a deleted conversation's files, a composer
 * draft that is removed or swept. A preview is found by the hash of the bytes it was made from, under every
 * converter version. Best effort: a preview that will not go is swept by OFFICE_PREVIEW_TTL_DAYS anyway.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface PreviewCleanupStorage {
    isAvailable(): boolean;
    listDated(prefix: string): Promise<Array<{ key: string }>>;
    deleteFile(key: string): Promise<unknown>;
    streamFile(key: string): Promise<{ stream: AsyncIterable<Buffer | Uint8Array | string> }>;
}

const realStorage = (): PreviewCleanupStorage => nodeRequire('../../../stores/storageStore.js') as PreviewCleanupStorage;
const isHex64 = (s: string): boolean => s.length === 64 && [...s].every((c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));

/** The sha-256 of a stored object's bytes, or null when it cannot be read. */
export async function hashOfObject(objectKey: string, storage: PreviewCleanupStorage = realStorage()): Promise<string | null> {
    try {
        const hash = createHash('sha256');
        for await (const chunk of (await storage.streamFile(objectKey)).stream) hash.update(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        return hash.digest('hex');
    } catch {
        return null;
    }
}

/** Remove this person's previews of the given byte hashes; how many went. */
export async function removePreviewsOf(userId: string, hashes: Iterable<string | null | undefined>, storage: PreviewCleanupStorage = realStorage()): Promise<number> {
    const wanted = new Set([...hashes].filter((h): h is string => typeof h === 'string' && isHex64(h)));
    if (!wanted.size || !userId || !storage.isAvailable()) return 0;
    const prefix = `users/${userId}/previews/`;
    let removed = 0;
    for (const { key: previewKey } of await storage.listDated(prefix).catch(() => [])) {
        const name = previewKey.slice(prefix.length);
        if (!wanted.has(name.slice(0, 64)) || name[64] !== '-') continue;
        await storage.deleteFile(previewKey).then(() => { removed += 1; }, () => undefined);
    }
    return removed;
}

/** Remove a stored object and the previews made of its bytes. */
export async function removeWithPreviews(userId: string, objectKey: string, storage: PreviewCleanupStorage = realStorage()): Promise<void> {
    const hash = await hashOfObject(objectKey, storage);
    await storage.deleteFile(objectKey).catch(() => undefined);
    if (hash) await removePreviewsOf(userId, [hash], storage);
}
