/**
 * A file of the Documents library inside a chat. "Ask Bee" on a library file puts a card of that file into the
 * conversation (usecases/files/askAboutLibraryFile.mts); from then on the chat's file tools treat it as a file of the
 * conversation, by its storage key (stores/document/libraryFileKeys.mts):
 *
 *   - reading (read_file, office_inspect, office_edit, view_file_pages, the panel's preview) goes through the
 *     library's own read rule: whoever may read the document reads the file, sealed or not (`readLibraryKey`,
 *     `readLibraryText`); everybody else gets nothing, whatever key a card or a request names;
 *   - a change made in the chat becomes the next version of the library file itself when the person may edit it
 *     (core/documents/fileVersionWriter.mts); a reader gets a copy in their own chat instead;
 *   - the picture of a sealed file is cached under a keyed id and stored encrypted (`previewInputOf`).
 */
import { createRequire } from 'node:module';
import { isLibraryFileKey, libraryFileUrl, parseLibraryFileKey } from '../../stores/document/libraryFileKeys.mts';
import type { FileBytes, FileVersionView } from '../../stores/document/libraryFileReads.mts';
import type { VersionInput, WriteOutcome } from '../../stores/document/libraryFileWrites.mts';

const nodeRequire = createRequire(import.meta.url);

export { isLibraryFileKey, parseLibraryFileKey };

export interface LibraryFileAccess {
    readByKey(key: string, actor: string, maxBytes?: number): Promise<FileBytes | null>;
    getFile(documentId: string, actor: string): Promise<{ versions: FileVersionView[] } | null>;
    addVersion(documentId: string, actor: string, input: VersionInput): Promise<WriteOutcome>;
    dropVersion(documentId: string, actor: string, wanted: { version: number; conversationId: string }): Promise<number | null>;
}

/** The library's file store (stores/documentStore.js libraryFiles), resolved at call time so a test can put its own in. */
export const librarySeams = {
    files: (): LibraryFileAccess => (nodeRequire('../../stores/documentStore.js') as { libraryFiles: LibraryFileAccess }).libraryFiles,
};

/** Whether a key may name a file of this person's chat: one under their own prefix, or a library file (checked on read). */
export function isFileKeyOf(key: unknown, userId: string | null | undefined): key is string {
    if (typeof key !== 'string' || !userId) return false;
    return key.startsWith(`users/${userId}/`) || isLibraryFileKey(key);
}

/** The address a card downloads a file from: a library file's own route, else the storage proxy. */
export function fileUrlOf(fileKey: string, storage: { buildProxyUrl(key: string): string }): string {
    const library = parseLibraryFileKey(fileKey);
    return library ? libraryFileUrl(library.documentId, library.version) : storage.buildProxyUrl(fileKey);
}

/**
 * A version of a Documents file stands for that file: its newest version among `files`, whatever name that one goes by
 * now (a new file takes its name from its first change, so its old name must still find what was written). Any other
 * file is itself.
 */
export function newestLibraryVersion<T extends { storageKey?: string | null; version?: number | null }>(files: readonly T[], file: T): T {
    const documentId = typeof file.storageKey === 'string' ? parseLibraryFileKey(file.storageKey)?.documentId : undefined;
    if (!documentId) return file;
    let newest = file;
    for (const f of files) {
        if ((f.version ?? 1) > (newest.version ?? 1) && typeof f.storageKey === 'string' && parseLibraryFileKey(f.storageKey)?.documentId === documentId) newest = f;
    }
    return newest;
}

/** This turn's versions of Documents files (the chat's own stored copies are read through their cards instead). */
export function libraryVersionsOf<T extends { storageKey?: string | null }>(versions: readonly T[] | null | undefined): T[] {
    return (versions ?? []).filter((v) => typeof v.storageKey === 'string' && isLibraryFileKey(v.storageKey));
}

const NOT_AVAILABLE = 'This file is not available to you.';

/** The bytes of a library file version for this reader, or the sentence that says why not (never throws). */
export async function readLibraryKey(key: string, userId: string, maxBytes = 0): Promise<{ file: FileBytes } | { error: string }> {
    try {
        const file = await librarySeams.files().readByKey(key, userId, maxBytes);
        return file ? { file } : { error: NOT_AVAILABLE };
    } catch (err) {
        const e = err as { status?: number; message?: string };
        if (e.status === 423) return { error: 'This file is encrypted and your encryption key is not loaded. Unlock it, then try again.' };
        return { error: e.message && e.status && e.status < 500 ? e.message : 'The kept copy of this file could not be opened.' };
    }
}

/** The most bytes a file of a chat is opened with (OFFICE_EDIT_MAX_FILE_BYTES). */
const chatFileMaxBytes = (): number => (nodeRequire('./ooxml/limits.mts') as typeof import('./ooxml/limits.mts')).officeEditLimits().maxFileBytes;

/**
 * The text of a library file version for this reader (read_file), read from its own bytes on this server, or the
 * sentence that says why not (never throws). The parser is told the format only, never the file's sealed name.
 */
export async function readLibraryText(key: string, userId: string): Promise<{ text: string } | { error: string }> {
    const read = await readLibraryKey(key, userId, chatFileMaxBytes());
    if ('error' in read) return read;
    try {
        const { parseDocument } = nodeRequire('./documentParser') as { parseDocument(b: Buffer, type: string, name: string): Promise<string> };
        return { text: await parseDocument(read.file.bytes, read.file.contentType, `file.${read.file.format}`) };
    } catch {
        return { error: 'The text of this file could not be read.' };
    }
}

export interface PreviewSource {
    bytes: Buffer;
    /** A sealed library file: the keyed id its picture is cached under, and how that picture is encrypted. */
    cacheId?: string;
    sealing?: { seal(pdf: Buffer): Buffer; open(stored: Buffer): Buffer };
}

/**
 * The bytes a picture of a file is made from: a library file through its document's read rule (with the keyed cache id
 * and seal of a sealed one), any other key as `readOwn` reads it. A library file this person may not read throws
 * `unavailable(sentence)`.
 */
export async function previewSourceOf(fileKey: string, userId: string, readOwn: () => Promise<Buffer>, unavailable: (sentence: string) => Error): Promise<PreviewSource> {
    if (!isLibraryFileKey(fileKey)) return { bytes: await readOwn() };
    const read = await readLibraryKey(fileKey, userId);
    if ('error' in read) throw unavailable(read.error);
    const { preview } = read.file;
    return { bytes: read.file.bytes, ...(preview ? { cacheId: preview.cacheId, sealing: preview.sealing } : {}) };
}
