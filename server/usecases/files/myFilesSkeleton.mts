/**
 * One stored chat message reduced to the fields the client builds its file list from
 * (agent-hub components/chat/sources/chatFileList.ts and sideFile/fileVersions.ts): the attachments of a
 * message, the file cards of an answer, its pictures and a restore. Built from an allow-list, field by
 * field: message text, extracted text, inline data (`content`, `data`), selections, tool output and any
 * field added later never pass.
 *
 * A storage key or a stored-file address (`/api/storage/file/<key>`) passes only when the key lies under
 * the asking person's own users/<id>/ prefix (core/documents/chatFiles.mts isOwnKey, the rule
 * routes/storageProxy.js serves by); any other one is left out, and a picture without an own address is
 * left out whole. A show-file card only re-shows a version that is already there (the client ignores it),
 * so it is left out too.
 */
import { isOwnKey } from '../../core/documents/chatFiles.mts';

export interface SkeletonAttachment {
    name: string;
    type?: string;
    url?: string;
    storageKey?: string;
    /** The person's own Documents file with these bytes (usecases/files/attachmentLibraryTwin.mts): the overview folds the upload under it. */
    library?: { documentId: string };
}
export interface SkeletonOfficeOf {
    name: string;
    version: number;
    storageKey?: string;
    line?: string;
    derivedFrom?: { name: string; version: number };
    /** A version of a Documents file: its document (the overview folds the chat's row under that file). */
    library?: { documentId: string };
}
export interface SkeletonCard {
    name: string;
    kind?: string;
    url?: string;
    documentId?: string;
    builtVersion?: string;
    source?: string;
    officeOf?: SkeletonOfficeOf;
}
export interface SkeletonImage { url: string; filename?: string; mimeType?: string }
export interface SkeletonMessage {
    role: 'user' | 'assistant';
    timestamp?: string | number;
    attachments?: SkeletonAttachment[];
    files?: SkeletonCard[];
    images?: SkeletonImage[];
    fileRestore?: { from: number; version: number };
}

type Fields = Record<string, unknown>;

const STORAGE_FILE = '/api/storage/file/';
const SHOW_FILE_SOURCE = 'show_file';

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
const recordOf = (v: unknown): Fields | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : null);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** `{ [name]: value }` when the value is a non-empty string, else nothing. */
function some<K extends string>(name: K, value: string): Partial<Record<K, string>> {
    return value ? { [name]: value } as Partial<Record<K, string>> : {};
}

/** The storage key behind a stored-file address (its query left out), or ''. */
function keyOfStorageUrl(url: string): string {
    if (!url.startsWith(STORAGE_FILE)) return '';
    try {
        return url.slice(STORAGE_FILE.length).split('?')[0]!.split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

/** A step out of a prefix: a `..` segment, a backslash or a NUL (the same test as utils/tempDownloadUrl.js hasTraversal). */
const stepsOut = (key: string): boolean => key.includes('\\') || key.includes('\0') || key.split('/').includes('..');

/** Whether a storage key is the person's own: under users/<id>/, without a step out of it. */
export function ownStorageKey(key: unknown, userId: string): key is string {
    return isOwnKey(key, userId) && !stepsOut(key);
}

/** Whether a stored-file address serves one of the person's own keys. */
export function ownStorageUrl(url: unknown, userId: string): url is string {
    return typeof url === 'string' && ownStorageKey(keyOfStorageUrl(url), userId);
}

const ownKeyText = (key: unknown, userId: string): string => (ownStorageKey(key, userId) ? key : '');
const ownUrlText = (url: unknown, userId: string): string => (ownStorageUrl(url, userId) ? url : '');

function attachmentOf(raw: unknown, userId: string): SkeletonAttachment | null {
    const a = recordOf(raw);
    const name = textOf(a?.name);
    if (!a || !name) return null;
    const documentId = textOf(recordOf(a.library)?.documentId);
    return {
        name, ...some('type', textOf(a.type)), ...some('url', ownUrlText(a.url, userId)), ...some('storageKey', ownKeyText(a.storageKey, userId)),
        ...(documentId ? { library: { documentId } } : {}),
    };
}

function derivedFromOf(raw: unknown): { derivedFrom?: { name: string; version: number } } {
    const d = recordOf(raw);
    const name = textOf(d?.name);
    const version = numberOf(d?.version);
    return name && version !== null ? { derivedFrom: { name, version } } : {};
}

function officeOfOf(raw: unknown, userId: string): { officeOf?: SkeletonOfficeOf } {
    const of = recordOf(raw);
    const name = textOf(of?.name);
    const version = numberOf(of?.version);
    if (!of || !name || version === null) return {};
    const documentId = textOf(recordOf(of.library)?.documentId);
    return { officeOf: {
        name, version, ...some('storageKey', ownKeyText(of.storageKey, userId)), ...some('line', textOf(of.line)), ...derivedFromOf(of.derivedFrom),
        ...(documentId ? { library: { documentId } } : {}),
    } };
}

function cardOf(raw: unknown, userId: string): SkeletonCard | null {
    const c = recordOf(raw);
    if (!c || c.source === SHOW_FILE_SOURCE) return null;
    const name = textOf(c.name) || textOf(recordOf(c.officeOf)?.name);
    if (!name) return null;
    return {
        name, ...some('kind', textOf(c.kind)), ...some('url', ownUrlText(c.url, userId)),
        ...some('documentId', textOf(c.documentId)), ...some('builtVersion', textOf(c.builtVersion)), ...some('source', textOf(c.source)),
        ...officeOfOf(c.officeOf, userId),
    };
}

function imageOf(raw: unknown, userId: string): SkeletonImage | null {
    const img = recordOf(raw);
    const url = ownUrlText(img?.url, userId);
    if (!img || !url) return null;
    return { url, ...some('filename', textOf(img.filename)), ...some('mimeType', textOf(img.mimeType)) };
}

function restoreOf(raw: unknown): { fileRestore?: { from: number; version: number } } {
    const r = recordOf(raw);
    const from = numberOf(r?.from);
    const version = numberOf(r?.version);
    return from !== null && version !== null ? { fileRestore: { from, version } } : {};
}

function kept<T>(raw: unknown, pick: (item: unknown, userId: string) => T | null, userId: string): T[] {
    return listOf(raw).map((item) => pick(item, userId)).filter((item): item is T => item !== null);
}

const nonEmpty = <K extends string, T>(name: K, items: T[]): Partial<Record<K, T[]>> => (items.length ? { [name]: items } as Partial<Record<K, T[]>> : {});

/**
 * The file fields of one stored message, or null when it carries none (or is not a user or assistant
 * message). `timestamp` is the message's own, when it has one.
 */
export function fileSkeletonOf(raw: unknown, userId: string): SkeletonMessage | null {
    const m = recordOf(raw);
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null;
    const files = {
        ...nonEmpty('attachments', kept(m.attachments, attachmentOf, userId)),
        ...nonEmpty('files', kept(m.files, cardOf, userId)),
        ...nonEmpty('images', kept(m.images, imageOf, userId)),
        ...restoreOf(m.fileRestore),
    };
    if (!Object.keys(files).length) return null;
    const timestamp = typeof m.timestamp === 'string' || numberOf(m.timestamp) !== null ? { timestamp: m.timestamp as string | number } : {};
    return { role: m.role, ...timestamp, ...files };
}
