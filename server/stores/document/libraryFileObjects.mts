/**
 * The bytes of library files in object storage: write, read back, and remove (one key, one file, every file of an
 * organisation). Through stores/storageStore.js, resolved at call time so a test can put its own store in
 * (`objectSeams.storage`). Nothing here checks access: ./libraryFiles.mts reads a key only for somebody who may read
 * its document.
 */
import { createRequire } from 'node:module';
import { libraryFilePrefix } from './libraryFileKeys.mts';

const nodeRequire = createRequire(import.meta.url);

export interface FileStorage {
    isAvailable(): boolean;
    uploadFile(key: string, buffer: Buffer, contentType: string): Promise<unknown>;
    streamFile(key: string): Promise<{ stream: AsyncIterable<Buffer | Uint8Array | string>; contentLength?: number }>;
    deleteFile(key: string): Promise<unknown>;
    deletePrefix(prefix: string): Promise<unknown>;
}

/** Bytes that cannot be kept or read now: storage down (503), the object gone (404), too large to open here (413). */
export class LibraryFileUnavailable extends Error {
    readonly status: number;
    readonly errorClass: string;
    constructor(message: string, status: number, errorClass: string) {
        super(message);
        this.status = status;
        this.errorClass = errorClass;
    }
}

const STORAGE_DOWN = [503, 'storage_unavailable'] as const;

export const objectSeams = {
    storage: (): FileStorage => nodeRequire('../storageStore.js') as FileStorage,
};

const log = (): { warn(...args: unknown[]): void } => nodeRequire('../../telemetry/log.js');

/** The content type a stored version is written with: opaque, the bytes may be encrypted. */
const STORED_TYPE = 'application/octet-stream';

export async function putObject(key: string, bytes: Buffer): Promise<void> {
    const storage = objectSeams.storage();
    if (!storage.isAvailable()) throw new LibraryFileUnavailable('File storage is not available right now, so the file cannot be kept.', ...STORAGE_DOWN);
    await storage.uploadFile(key, bytes, STORED_TYPE);
}

/** The stored bytes of a key, at most `maxBytes` (0 = no cap). */
export async function getObject(key: string, maxBytes = 0): Promise<Buffer> {
    const storage = objectSeams.storage();
    if (!storage.isAvailable()) throw new LibraryFileUnavailable('File storage is not available right now, so the file cannot be opened.', ...STORAGE_DOWN);
    let source: Awaited<ReturnType<FileStorage['streamFile']>>;
    try {
        source = await storage.streamFile(key);
    } catch {
        throw new LibraryFileUnavailable('The kept copy of this file could not be found any more.', 404, 'file_not_found');
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of source.stream) {
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
        length += bytes.length;
        // The encryption header and tag add 33 bytes to what was stored.
        if (maxBytes > 0 && length > maxBytes + 64) throw new LibraryFileUnavailable('This file is too large to be opened here.', 413, 'file_too_large');
        chunks.push(bytes);
    }
    return Buffer.concat(chunks, length);
}

/** Remove keys after the write that replaced them committed; a key that will not go is logged, never thrown. */
export async function removeObjects(keys: readonly string[]): Promise<void> {
    if (!keys.length) return;
    const storage = objectSeams.storage();
    await Promise.all(keys.map((key) => Promise.resolve(storage.deleteFile(key)).catch((e: Error) => {
        log().warn('[LibraryFiles] a replaced file version could not be removed:', e.message);
    })));
}

/** Every version of one file (deleted for good). Throws when storage cannot delete, so the caller can report it. */
export async function removeFileObjects(ownerId: string, documentId: string): Promise<void> {
    await objectSeams.storage().deletePrefix(libraryFilePrefix(ownerId, documentId));
}

type GetAll = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

/**
 * The bytes of every library file of an organisation, before its rows go (stores/user/orgErasure.js). The rows
 * cascade with their documents; the objects would not.
 */
export async function eraseOrganisationFiles(orgId: string, getAll: GetAll = (nodeRequire('../../db.js') as { getAll: GetAll }).getAll): Promise<number> {
    // A parameter keeps db.run from reading the statement as schema work.
    const present = await getAll('SELECT to_regclass($1::text) IS NOT NULL AS present', ['studio_document_files']);
    if (!present[0]?.present) return 0;
    const rows = await getAll("SELECT id, user_id FROM studio_documents WHERE organization_id = $1 AND doc_type = 'file'", [orgId]);
    for (const row of rows) await removeFileObjects(String(row.user_id), String(row.id));
    return rows.length;
}
