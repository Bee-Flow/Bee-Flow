/**
 * The bytes behind a chat's Office files, and the changed copies office_edit stores.
 *
 *   - readOwnFile: the bytes behind a storage key, only under the asking person's own
 *     users/<id>/ prefix, cut off at OFFICE_EDIT_MAX_FILE_BYTES; a library file's key is read through
 *     its document's read rule (./libraryFileSource.mts).
 *   - storeVersion: a changed copy under the person's prefix (users/<id>/documents/),
 *     never over the original; served by the storage proxy.
 *   - versionCard: the `file` card the chat shows under the reply. It carries
 *     `officeOf: { name, version, derivedFrom, storageKey, format, packageHash, changed?, lastChange?, line? }`,
 *     which core/documents/chatFiles.mts reads back so a name finds its latest version; `changed`
 *     holds the refs of the changed objects (the client highlights them), `lastChange` one line
 *     about the edit for the files list of later turns, `line` the name of the file a copy saved
 *     under another name continues (officeFileRef.mts lineOf): the panel shows that file's upload as
 *     version 1 of the copy, labelled as the original.
 *   - OfficeTurnFiles: what one turn adds to the conversation's files (its own uploads,
 *     the versions it stored) and the per-file queue that runs edits of one file one
 *     after the other.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { collectChatFiles, isOwnKey, versionFileOf, type ChatFile } from './chatFiles.mts';
import { isLibraryFileKey, readLibraryKey } from './libraryFileSource.mts';
import { exceeds } from './ooxml/limits.mts';

export interface OfficeStorage {
    isAvailable(): boolean;
    streamFile(key: string): Promise<{ stream: Readable; contentLength?: number }>;
    uploadSealedFile(key: string, buffer: Buffer, contentType: string, scope: { type: 'ud'; id: string }): Promise<unknown>;
    buildKey(userId: string, category: string, filename: string): string;
    buildProxyUrl(key: string): string;
}

export class OfficeFileUnavailable extends Error {}

/** The content type a stored copy is served with, by format. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    docm: 'application/vnd.ms-word.document.macroEnabled.12',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
    pdf: 'application/pdf',
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
});

/** The card kind the chat draws an icon for. */
const CARD_KIND: Readonly<Record<string, string>> = Object.freeze({
    docx: 'word', docm: 'word', xlsx: 'spreadsheet', xlsm: 'spreadsheet', pptx: 'presentation', pptm: 'presentation',
    png: 'image', jpeg: 'image', webp: 'image', gif: 'image',
});

export function sha256(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** The bytes behind a key of this person, at most `maxBytes` (0 = no cap). */
export async function readOwnFile(key: string, userId: string, storage: OfficeStorage, maxBytes: number): Promise<Buffer> {
    // A file of the Documents library: read through the document's own read rule, opened when it is sealed.
    if (isLibraryFileKey(key)) {
        const read = await readLibraryKey(key, userId, maxBytes);
        if ('error' in read) throw new OfficeFileUnavailable(read.error);
        return read.file.bytes;
    }
    if (!isOwnKey(key, userId)) throw new OfficeFileUnavailable('This file is not available to you.');
    if (!storage.isAvailable()) throw new OfficeFileUnavailable('File storage is not available right now, so the file cannot be opened.');
    let source: { stream: Readable; contentLength?: number };
    try {
        source = await storage.streamFile(key);
    } catch {
        throw new OfficeFileUnavailable('The kept copy of this file could not be found any more.');
    }
    if (source.contentLength && exceeds(source.contentLength, maxBytes)) {
        source.stream.destroy();
        throw new OfficeFileUnavailable('This file is too large to be opened here.');
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of source.stream) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        length += bytes.length;
        if (exceeds(length, maxBytes)) {
            source.stream.destroy();
            throw new OfficeFileUnavailable('This file is too large to be opened here.');
        }
        chunks.push(bytes);
    }
    return Buffer.concat(chunks, length);
}

/** A file name safe as the last part of a storage key. */
function keySafe(name: string): string {
    let out = '';
    for (const ch of name) out += (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '.' || ch === '-' || ch === '_' ? ch : '_';
    return out.slice(-120) || 'file';
}

/** Store a changed copy under the person's own prefix; its key and the address it is downloaded from. */
export async function storeVersion(
    { userId, name, bytes, format }: { userId: string; name: string; bytes: Buffer; format: string },
    storage: OfficeStorage,
): Promise<{ key: string; url: string }> {
    if (!storage.isAvailable()) throw new OfficeFileUnavailable('File storage is not available right now, so the changed copy cannot be kept.');
    const key = storage.buildKey(userId, 'documents', `${Date.now()}_${randomBytes(3).toString('hex')}_${keySafe(name)}`);
    await storage.uploadSealedFile(key, bytes, CONTENT_TYPES[format] || 'application/octet-stream', { type: 'ud', id: userId });
    return { key, url: storage.buildProxyUrl(key) };
}

export interface VersionCardInput {
    name: string;
    version: number;
    derivedFrom: { name: string; version: number };
    key: string;
    url: string;
    format: string;
    bytes: Buffer;
    /** Refs of the changed objects ("s2/7"), at most MAX_CHANGED_REFS. */
    changed?: readonly string[];
    /** One line about the edit. */
    summary?: string;
    /** The line the version belongs to (officeFileRef.mts lineOf); kept only when it is not `name`. */
    line?: string;
    /** A version of a Documents file: its document, whose version list is the one the chat shows (GET /api/studio-documents/:id/file). */
    library?: { documentId: string } | null;
}

const MAX_CHANGED_REFS = 500;

/** The `file` card of a stored copy (shown under the reply, kept with the message). */
export function versionCard(v: VersionCardInput): Record<string, unknown> {
    return {
        kind: CARD_KIND[v.format] || 'file',
        name: v.name,
        url: v.url,
        size: v.bytes.length,
        mimeType: CONTENT_TYPES[v.format] || 'application/octet-stream',
        source: 'office_edit',
        officeOf: {
            name: v.name, version: v.version, derivedFrom: v.derivedFrom, storageKey: v.key, format: v.format, packageHash: sha256(v.bytes),
            ...(v.changed?.length ? { changed: v.changed.slice(0, MAX_CHANGED_REFS) } : {}), ...(v.summary ? { lastChange: v.summary } : {}),
            ...(v.line && v.line.toLowerCase() !== v.name.toLowerCase() ? { line: v.line } : {}),
            ...(v.library ? { library: { documentId: v.library.documentId } } : {}),
        },
        ...(v.library ? { documentId: v.library.documentId } : {}),
    };
}

/** What one turn adds to the files of its conversation. */
export interface OfficeTurnFiles {
    /** The sidecars this turn kept of its own uploads (empty until they are read). */
    uploads(): unknown;
    /** The copies stored in this turn, oldest first. */
    versions: ChatFile[];
    /** Run `work` after every earlier piece of work on the same file name in this turn. */
    serialise<T>(name: string, work: () => Promise<T>): Promise<T>;
    /** What the person selected in the file panel for this turn (set by the chat turn). */
    selection?: () => { name: string; version: number; items: string[]; roles?: Record<string, string> } | null;
    /** Whether this turn offers page pictures (view_file_pages); undefined when not known. */
    pagesViewable?: () => boolean;
    /** The person's message of this turn (whether it asks for a picture to be replaced). */
    message?: () => string;
    /** A retry may intentionally start before its own previous answer, with the observed library head as a precondition. */
    retryHeadKey?: (documentId: string, sourceKey: string) => string | undefined;
    /** The matching first version of a new, empty file owned by the caller. */
    isBlankKey?: (documentId: string, sourceKey: string) => boolean;
}

export function createOfficeTurnFiles(uploads: () => unknown = () => []): OfficeTurnFiles {
    const queues = new Map<string, Promise<unknown>>();
    return {
        uploads,
        versions: [],
        serialise<T>(name: string, work: () => Promise<T>): Promise<T> {
            const key = name.toLowerCase();
            const before = queues.get(key) ?? Promise.resolve();
            const next = before.then(work, work);
            queues.set(key, next.catch(() => undefined));
            return next;
        },
    };
}

/** The files a call may open: the conversation's earlier files, this turn's uploads, this turn's copies. */
export function filesOfTurn(earlier: readonly ChatFile[] | null | undefined, turn: OfficeTurnFiles | null | undefined, userId: string): ChatFile[] {
    const uploads = turn ? turn.uploads() : [];
    const current = collectChatFiles([{ attachments: Array.isArray(uploads) ? uploads : [] }], userId, { trusted: true });
    return [...(earlier ?? []), ...current, ...(turn ? turn.versions : [])];
}

/** Remember a stored copy for the rest of the turn. */
export function rememberVersion(turn: OfficeTurnFiles | null | undefined, card: Record<string, unknown>, known: ChatFile[], userId: string): void {
    const file = versionFileOf(card.officeOf as Parameters<typeof versionFileOf>[0], known, userId);
    if (turn && file) turn.versions.push(file);
}
