/**
 * A member's own copy of a small picture found on the web (a search result's picture, a site's icon), in object
 * storage the way web_screenshot keeps its pictures: users/<id>/images/, so /api/storage/file/... serves it to its
 * owner only, as the type it was stored with and never sniffed.
 *
 *   storeOwnCopy(bytes, { stem, ext, mimeType }, userId, storage)   the own-origin address of the copy
 *   imageStorageOf(deps)                                            a test's storage, else object storage
 *
 * The name is the content hash: the same bytes found twice are one file, and nothing in the name says where they
 * came from. The caller has already decided what the bytes are, by their signature (./webImages.mts, ./siteIcons.mts).
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** The part of stores/storageStore.js a kept picture needs. */
export interface ImageStorage {
    isAvailable(): boolean;
    buildKey(userId: string, category: string, filename: string): string;
    headFile(key: string): Promise<unknown>;
    uploadFile(key: string, bytes: Buffer, contentType: string): Promise<unknown>;
    buildProxyUrl(key: string): string;
}

function defaultStorage(): ImageStorage {
    return nodeRequire('../../stores/storageStore') as ImageStorage;
}

/** Where kept pictures go: a test's storage, else object storage. */
export function imageStorageOf(deps: { storage?: ImageStorage } = {}): ImageStorage {
    return deps.storage || defaultStorage();
}

/** The writes in flight, by storage key. */
const storing = new Map<string, Promise<void>>();

/**
 * The member's copy of a file, named by its content (images/<stem>-<hash>.<ext>): the same bytes twice are one
 * file. Returns the own-origin address (/api/storage/file/...), served as `mimeType`.
 */
export async function storeOwnCopy(bytes: Buffer, file: { stem: string; ext: string; mimeType: string }, userId: string, storage: ImageStorage = defaultStorage()): Promise<string> {
    const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 40);
    const key = storage.buildKey(userId, 'images', `${file.stem}-${hash}.${file.ext}`);
    // Two hits of one search with the same picture arrive together: one write.
    let pending = storing.get(key);
    if (!pending) {
        pending = (async () => {
            const exists = await storage.headFile(key).then(() => true, () => false);
            if (!exists) await storage.uploadFile(key, bytes, file.mimeType);
        })().finally(() => storing.delete(key));
        storing.set(key, pending);
    }
    await pending;
    return storage.buildProxyUrl(key);
}
