/**
 * Reading library files (./libraryFiles.mts): one file with its versions, the bytes of a version, a version by its
 * storage key (the chat's file tools and the preview route ask that way). Every read goes through the document's
 * own read rule (documentStore.getDocument): its owner, the people it is shared with, the members of its project.
 * `sameFileOf` finds the person's own file that holds given bytes (a chat upload of a file already in Documents).
 */
import { contentKeyOf, decryptBytes, encryptBytes, isEncrypted } from './libraryFileCrypto.mts';
import { contentTypeOf, familyOfFormat } from './libraryFileFormats.mts';
import { libraryFileUrl, parseLibraryFileKey } from './libraryFileKeys.mts';
import { getObject } from './libraryFileObjects.mts';
import type { Actor, DocView, FileOrigin, LibraryFileDeps, Row, VersionMeta } from './libraryFiles.mts';

export interface FileVersionView {
    version: number;
    format: string;
    size: number;
    by: VersionMeta['by'] | null;
    from: number | null;
    conversationId: string | null;
    /** Saved from a chat: the version number it has there. */
    chatVersion: number | null;
    name: string | null;
    createdBy: string | null;
    createdAt: unknown;
    /** Where the panel's preview route and the chat's file tools find this version. */
    storageKey: string;
    url: string;
}

export interface FileFacts { title: string; format: string; family: string | null; version: number; size: number; origin: FileOrigin | null; versions: number }

/** How the picture of a sealed file is cached: under its keyed id, encrypted under the file's own key. */
export interface PreviewSeal { cacheId: string; sealing: { seal(pdf: Buffer): Buffer; open(stored: Buffer): Buffer } }

export interface FileBytes { bytes: Buffer; format: string; contentType: string; version: number; title: string; documentId: string; preview?: PreviewSeal }

/** The preview seal of a version of a sealed file; none for a file in clear (its picture is cached like any other). */
function previewSealOf(file: Row, version: Row): PreviewSeal | undefined {
    const fileKey = typeof file.file_key === 'string' && file.file_key ? file.file_key : null;
    const cacheId = String(version.content_key || '');
    if (!fileKey || cacheId.length !== 64) return undefined;
    const bound = `preview:${cacheId}`;
    return { cacheId, sealing: { seal: (pdf) => encryptBytes(pdf, fileKey, bound), open: (stored) => decryptBytes(stored, fileKey, bound) } };
}

/** How many of the person's files of the same format and size `sameFileOf` compares. */
const SAME_FILE_CANDIDATES = 10;

const userOf = (actor: Actor): string => (typeof actor === 'string' ? actor : actor.userId);
const asObject = <T,>(value: unknown): T | null => {
    if (!value) return null;
    if (typeof value === 'string') { try { return JSON.parse(value) as T; } catch { return null; } }
    return value as T;
};

export function versionView(row: Row, documentId: string): FileVersionView {
    const meta = asObject<VersionMeta>(row.meta);
    const version = Number(row.version);
    return {
        version, format: String(row.format), size: Number(row.size) || 0, by: meta?.by ?? null, from: meta?.from ?? null,
        conversationId: meta?.conversationId ?? null, chatVersion: typeof meta?.chatVersion === 'number' ? meta.chatVersion : null, name: meta?.name ?? null, createdBy: (row.created_by as string | null) ?? null,
        createdAt: row.created_at, storageKey: String(row.storage_key), url: libraryFileUrl(documentId, version),
    };
}

/** Whether `userId` may make a new version of this document: its owner, an editor it is shared with, a project editor. */
export function mayEditFile(doc: DocView, userId: string): boolean {
    return doc.userId === userId || doc.sharingRole === 'editor' || doc.projectRole === 'editor' || doc.projectRole === 'owner';
}

/**
 * The person's own library file (listed, not archived) one of whose versions has exactly these bytes, newest first, or
 * null. A file kept out of the list (a connected folder's working copy) never counts: nothing would stand for the upload.
 * Candidates by the version's format and size, which are kept in clear; the bytes are compared by the version's content
 * key, the keyed HMAC under the file's own key, so nothing new about the bytes is stored.
 */
async function sameFileIn(
    deps: LibraryFileDeps,
    rowsOf: (documentId: string) => Promise<{ file: Row | null; versions: Row[] }>,
    { userId, bytes, format }: { userId: string; bytes: Buffer; format: string },
): Promise<string | null> {
    await deps.initDB();
    const candidates = await deps.rawGetAll(`SELECT d.id FROM studio_documents d
        WHERE d.user_id = $1 AND d.doc_type = 'file' AND d.archived IS NOT TRUE AND d.hidden_from_list = false
          AND EXISTS (SELECT 1 FROM studio_document_file_versions v WHERE v.document_id = d.id AND v.format = $2 AND v.size = $3)
        ORDER BY d.updated_at DESC LIMIT ${SAME_FILE_CANDIDATES}`, [userId, format, bytes.length]);
    for (const candidate of candidates) {
        const { file, versions } = await rowsOf(String(candidate.id));
        if (!file) continue;
        const key = contentKeyOf(bytes, typeof file.file_key === 'string' && file.file_key ? file.file_key : null);
        if (versions.some((v) => v.content_key === key)) return String(candidate.id);
    }
    return null;
}

export function makeFileReads(deps: LibraryFileDeps) {
    /** The file's row and its versions, oldest first, their sealed fields opened. */
    async function rowsOf(documentId: string): Promise<{ file: Row | null; versions: Row[] }> {
        const [file] = await deps.getAll('SELECT * FROM studio_document_files WHERE document_id = $1', [documentId]);
        const versions = await deps.getAll('SELECT * FROM studio_document_file_versions WHERE document_id = $1 ORDER BY version', [documentId]);
        return { file: file ?? null, versions };
    }

    function factsOf(file: Row, versions: readonly Row[]): FileFacts {
        const current = versions[versions.length - 1];
        const format = String(file.format);
        return {
            title: String(file.title ?? ''), format, family: familyOfFormat(format), version: Number(file.current_version) || 1,
            size: Number(current?.size) || 0, origin: asObject<FileOrigin>(file.origin), versions: versions.length,
        };
    }

    /** A document as getDocument answers it, with a library file's title in `name` and its facts in `file`. */
    async function withFileFacts<T extends DocView | null>(doc: T): Promise<T> {
        if (!doc || doc.docType !== 'file') return doc;
        const { file, versions } = await rowsOf(doc.id);
        if (!file) return doc;
        const facts = factsOf(file, versions);
        return { ...doc, name: facts.title, file: facts };
    }

    /** A file's title (as `name`) and facts (as `file`), for documentStore.getDocument; empty when it has none. */
    async function fileFactsOf(documentId: string): Promise<{ name?: string; file?: FileFacts }> {
        const { file, versions } = await rowsOf(documentId);
        if (!file) return {};
        const facts = factsOf(file, versions);
        return { name: facts.title, file: facts };
    }

    async function getFileDocument(documentId: string, actor: Actor): Promise<DocView | null> {
        const doc = await deps.getDocument(documentId, actor);
        return doc && doc.docType === 'file' ? withFileFacts(doc) : null;
    }

    /** One file for its reader: the document, its facts, every version, and whether the reader may change it. */
    async function getFile(documentId: string, actor: Actor) {
        const doc = await deps.getDocument(documentId, actor);
        if (!doc || doc.docType !== 'file') return null;
        const { file, versions } = await rowsOf(documentId);
        if (!file) return null;
        const facts = factsOf(file, versions);
        return { document: { ...doc, name: facts.title, file: facts }, versions: versions.map((v) => versionView(v, documentId)), canEdit: mayEditFile(doc, userOf(actor)) };
    }

    async function bytesOf(file: Row, version: Row, maxBytes: number): Promise<Buffer> {
        const stored = await getObject(String(version.storage_key), maxBytes);
        const fileKey = typeof file.file_key === 'string' && file.file_key ? file.file_key : null;
        if (fileKey) return decryptBytes(stored, fileKey, String(version.id));
        if (isEncrypted(stored)) throw deps.failure('This file cannot be opened.', 423, 'file_sealed');
        return stored;
    }

    /** The bytes of one version (the current one without `version`) for a reader of the document; null when there is none. */
    async function readVersion(documentId: string, actor: Actor, version?: number | null, maxBytes = 0): Promise<FileBytes | null> {
        const doc = await deps.getDocument(documentId, actor);
        if (!doc || doc.docType !== 'file') return null;
        const { file, versions } = await rowsOf(documentId);
        const wanted = version ? versions.find((v) => Number(v.version) === version) : versions[versions.length - 1];
        if (!file || !wanted) return null;
        const format = String(wanted.format);
        return { bytes: await bytesOf(file, wanted, maxBytes), format, contentType: contentTypeOf(format), version: Number(wanted.version), title: String(file.title ?? ''), documentId };
    }

    /** A version by its storage key, for a reader of its document; null for any other key or reader. */
    async function readByKey(key: string, actor: Actor, maxBytes = 0): Promise<FileBytes | null> {
        const parsed = parseLibraryFileKey(key);
        if (!parsed) return null;
        const doc = await deps.getDocument(parsed.documentId, actor);
        if (!doc || doc.docType !== 'file') return null;
        const { file, versions } = await rowsOf(parsed.documentId);
        const wanted = versions.find((v) => v.storage_key === key);
        if (!file || !wanted) return null;
        const format = String(wanted.format);
        const preview = previewSealOf(file, wanted);
        return {
            bytes: await bytesOf(file, wanted, maxBytes), format, contentType: contentTypeOf(format), version: Number(wanted.version),
            title: String(file.title ?? ''), documentId: parsed.documentId, ...(preview ? { preview } : {}),
        };
    }

    return { getFile, getFileDocument, withFileFacts, fileFactsOf, readVersion, readByKey, sameFileOf: (userId: string, bytes: Buffer, format: string) => sameFileIn(deps, rowsOf, { userId, bytes, format }), fileRowsOf: rowsOf, fileBytesOf: bytesOf };
}

export type FileReads = ReturnType<typeof makeFileReads>;
