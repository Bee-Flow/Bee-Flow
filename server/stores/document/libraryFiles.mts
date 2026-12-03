/**
 * Files in the Documents library: a Word, Excel or PowerPoint file, a PDF or a picture kept as the file it is, with
 * its versions. A library file is a row of `studio_documents` (doc_type `file`), so it is owned, listed, filed in a
 * folder, shared, moved into a project, archived and deleted exactly as every other document is, through the same
 * access rules (stores/documentStore.js). What only a file has sits in two tables of its own:
 *
 *   studio_document_files          one row per file: its title and origin (sealed), its own data key (sealed), its
 *                                  format and current version, and for a file saved from a chat the keyed lookup
 *                                  key of where it came from (`origin_key`, ./libraryFileCrypto.mts originKeysOf)
 *   studio_document_file_versions  one row per version: where its bytes are (./libraryFileKeys.mts), its size, its
 *                                  keyed duplicate key and its facts (who made it, how; sealed)
 *
 * Version 1 is what was added (an upload, the file saved from a chat with all its versions, an import). Each change
 * the AI makes and each restore is the next version, under the chat's own cap (OFFICE_EDIT_MAX_VERSIONS), whoever
 * makes it: one file, one version line, the same seen from Documents and from the chat that changed it.
 *
 * Encryption: ./libraryFileCrypto.mts. The `name` column holds the title only while the file is kept in clear; a
 * sealed file has an empty name there and its title in `studio_document_files.title`, which the reads fill in.
 *
 * Built by stores/documentStore.js (`makeLibraryFiles(deps)`) over its own access rules; the reads, the writes and
 * the list's part live in ./libraryFileReads.mts, ./libraryFileWrites.mts and ./libraryFileList.mts.
 */
import { randomUUID } from 'node:crypto';
import {
    contextOf, contentKeyOf, encryptBytes, FILE_TYPE, newFileKey, originKeysOf, sealFileFields, VERSION_TYPE, type Client, type CryptoContext, type OriginRef,
} from './libraryFileCrypto.mts';
import { fileTitle, LIBRARY_FILE_FORMATS } from './libraryFileFormats.mts';
import { libraryFileKey } from './libraryFileKeys.mts';
import { libraryFileLimits } from './libraryFileLimits.mts';
import { putObject, removeObjects } from './libraryFileObjects.mts';
import { makeFileReads } from './libraryFileReads.mts';
import { makeFileWrites } from './libraryFileWrites.mts';
import { makeFileList } from './libraryFileList.mts';

export type Row = Record<string, unknown>;
export type Actor = string | { userId: string; isAdmin?: boolean };
export interface DocView { id: string; userId: string; name: string; docType: string; projectId?: string | null; sharingRole?: string; projectRole?: string | null; archived?: boolean; [key: string]: unknown }

export interface LibraryFileDeps {
    initDB(): Promise<unknown>;
    getDocument(id: string, actor: Actor): Promise<DocView | null>;
    lockForWrite(client: Client, id: string, actor: { userId: string; isAdmin?: boolean }): Promise<{ row: Row; asMember: boolean } | null>;
    /** The store's transaction, whose reads open sealed fields. */
    withTransaction<T>(fn: (client: Client) => Promise<T>): Promise<T>;
    /** Reads that open sealed fields (a field that will not open throws). */
    getAll(sql: string, params?: unknown[]): Promise<Row[]>;
    /** Reads that leave sealed fields as they are stored. */
    rawGetAll(sql: string, params?: unknown[]): Promise<Row[]>;
    /** The library's read rule over alias `alias`, with the reader as $2. */
    accessSql(alias: string): string;
    assertFolder(id: string, userId: string): Promise<void>;
    failure(message: string, status?: number, errorClass?: string): Error;
}

export const FILE_DOC_TYPE = 'file';

export const FILES_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_document_files (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL UNIQUE REFERENCES studio_documents(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT '',
        origin JSONB,
        file_key TEXT,
        format TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS studio_document_file_versions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES studio_documents(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        storage_key TEXT NOT NULL,
        format TEXT NOT NULL,
        size BIGINT NOT NULL DEFAULT 0,
        content_key TEXT NOT NULL,
        meta JSONB,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (document_id, version)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_document_file_versions_key ON studio_document_file_versions(storage_key)`,
    // A document made beside a file: `conversation:<id>` (a chat built a file and kept this copy), `conversation` (a
    // chat build whose conversation could not be told), `file:<documentId>` (made from a library file). The list folds
    // such a row under its file; `hidden_from_list` keeps an internal copy out of the list altogether.
    `ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS copy_of TEXT`,
    `ALTER TABLE studio_documents ADD COLUMN IF NOT EXISTS hidden_from_list BOOLEAN NOT NULL DEFAULT false`,
    // A file saved from a chat is found again by its person, conversation and file line (a keyed HMAC, never the
    // conversation or the name): saving it again is the same file. One file per key.
    `ALTER TABLE studio_document_files ADD COLUMN IF NOT EXISTS origin_key TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_document_files_origin ON studio_document_files(origin_key) WHERE origin_key IS NOT NULL`,
]);

/** How a file came into the library: `upload` (added here), `conversation` (saved from a chat), `file` (made from another file). */
export interface FileOrigin {
    kind: 'upload' | 'conversation' | 'file' | 'import' | 'blank';
    conversationId?: string;
    conversationTitle?: string;
    /** Saved from a chat: the file line of that conversation it is (the chat's file of that name folds under it). */
    line?: string;
    fromDocumentId?: string;
    fromName?: string;
    fromVersion?: number;
}

/** What made a version: `upload` (added), `edit` (the AI changed it), `restore`, `conversation` (saved from a chat). */
export interface VersionMeta {
    by: 'upload' | 'edit' | 'restore' | 'conversation' | 'import' | 'blank';
    from?: number;
    conversationId?: string;
    /** Saved from a chat: the version number it has in that chat. */
    chatVersion?: number;
    /** The file's name at this version, when it differs from the title. */
    name?: string;
}

export interface NewVersion { bytes: Buffer; format: string; meta: VersionMeta; createdBy?: string | null }

export interface AddFileInput {
    userId: string;
    title: string;
    versions: NewVersion[];
    origin: FileOrigin;
    folderId?: string | null;
    projectId?: string | null;
    /** The caller checked that the person belongs to the project's organisation (as createDocument's projectOrgChecked). */
    projectOrgChecked?: boolean;
    /** Saved from a chat: the conversation and file line it is found again by (findByOrigin). */
    originRef?: OriginRef | null;
}

type Written = NewVersion & { version: number; objectKey: string; contentKey: string; id: string };

function checkVersions(deps: LibraryFileDeps, versions: readonly NewVersion[]): void {
    const { failure } = deps;
    if (!versions.length) throw failure('A file needs its bytes.', 422, 'file_empty');
    const { maxBytes } = libraryFileLimits();
    for (const v of versions) {
        if (!LIBRARY_FILE_FORMATS.includes(v.format)) throw failure('Documents keeps Word, Excel, PowerPoint and PDF files and pictures.', 415, 'file_type_unsupported');
        if (!v.bytes.length) throw failure('This file is empty.', 422, 'file_empty');
        if (maxBytes > 0 && v.bytes.length > maxBytes) throw failure('This file is larger than Documents keeps.', 413, 'file_too_large');
    }
}

async function checkCount(deps: LibraryFileDeps, userId: string): Promise<void> {
    const { maxPerUser } = libraryFileLimits();
    if (maxPerUser <= 0) return;
    const [count] = await deps.rawGetAll("SELECT COUNT(*)::int AS n FROM studio_documents WHERE user_id = $1 AND doc_type = 'file'", [userId]);
    if (Number(count?.n) >= maxPerUser) throw deps.failure('You have reached the number of files Documents keeps for one person.', 409, 'file_limit_reached');
}

async function ownOrgOf(deps: LibraryFileDeps, userId: string): Promise<string | null> {
    const [owner] = await deps.rawGetAll('SELECT "organizationId" FROM users WHERE id = $1', [userId]);
    return (owner?.organizationId as string | undefined) || null;
}

/** The organisation and project a new file is kept in: the owner's, and a project of the same organisation. */
async function placeOf(deps: LibraryFileDeps, input: AddFileInput): Promise<{ org: string | null; own: string | null; projectId: string | null }> {
    const own = await ownOrgOf(deps, input.userId);
    await checkCount(deps, input.userId);
    if (input.folderId) await deps.assertFolder(input.folderId, input.userId);
    if (!input.projectId) return { org: own, own, projectId: null };
    const [project] = await deps.rawGetAll('SELECT organization_id FROM projects WHERE id = $1', [input.projectId]);
    if (!project) throw deps.failure('Project not found', 404, 'project_not_found');
    const projectOrg = (project.organization_id as string | null) || null;
    if (input.projectOrgChecked === true) return { org: projectOrg || own, own, projectId: input.projectId };
    if ((projectOrg || '') !== (own || '')) throw deps.failure('This project belongs to another organization', 409, 'project_org_mismatch');
    return { org: own, own, projectId: input.projectId };
}

/** Write the bytes of every version, encrypted when the file is; what was written, for the rows and for a rollback. */
async function putVersions(documentRow: Row, versions: readonly NewVersion[], fileKey: string | null): Promise<Written[]> {
    const written: Written[] = [];
    try {
        for (const [i, v] of versions.entries()) {
            const id = randomUUID();
            const objectKey = libraryFileKey(String(documentRow.user_id), String(documentRow.id), i + 1, v.format);
            await putObject(objectKey, fileKey ? encryptBytes(v.bytes, fileKey, id) : v.bytes);
            written.push({ ...v, version: i + 1, objectKey, id, contentKey: contentKeyOf(v.bytes, fileKey) });
        }
    } catch (e) {
        await removeObjects(written.map((w) => w.objectKey));
        throw e;
    }
    return written;
}

interface Made { title: string; fileKey: string | null; context: CryptoContext | null; written: Written[]; originKey: string | null }

async function insertRows(client: Client, documentRow: Row, input: AddFileInput, made: Made): Promise<void> {
    const last = made.written[made.written.length - 1] as Written;
    await client.query(`INSERT INTO studio_documents (id, user_id, organization_id, name, doc_type, description, body_html, css, settings, kind, visibility,
            folder_id, categories, version_id, project_id, updated_by)
        VALUES ($1, $2, $3, $4, 'file', '', '', '', '{}'::jsonb, 'document', 'private', $5, '[]'::jsonb, $6, $7, $2)`,
    [documentRow.id, documentRow.user_id, documentRow.organization_id, made.context ? '' : made.title.slice(0, 200), input.folderId || null, last.id, documentRow.project_id]);
    const file = await sealFileFields({ id: randomUUID(), title: made.title, origin: input.origin, file_key: made.fileKey }, documentRow, FILE_TYPE, made.context);
    await client.query(`INSERT INTO studio_document_files (id, document_id, title, origin, file_key, format, current_version, origin_key)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [file.id, documentRow.id, file.title, JSON.stringify(file.origin), file.file_key, last.format, last.version, made.originKey]);
    for (const w of made.written) {
        const row = await sealFileFields({ id: w.id, meta: w.meta }, documentRow, VERSION_TYPE, made.context);
        await client.query(`INSERT INTO studio_document_file_versions (id, document_id, version, storage_key, format, size, content_key, meta, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [w.id, documentRow.id, w.version, w.objectKey, w.format, w.bytes.length, w.contentKey, JSON.stringify(row.meta), w.createdBy ?? input.userId]);
    }
}

/** Two saves of one chat file at once: the second finds the first's row (the unique origin key). */
const isOriginClash = (e: unknown): boolean => {
    const err = e as { code?: string; constraint?: string; message?: string };
    return err?.code === '23505' && String(err.constraint || err.message || '').includes('uq_studio_document_files_origin');
};

export function makeLibraryFiles(deps: LibraryFileDeps) {
    const reads = makeFileReads(deps);

    /**
     * The library file this person saved from this conversation's file line, or null. Only their own, wherever it is
     * filed now (a folder, a project, the archive).
     */
    async function findByOrigin(userId: string, ref: OriginRef): Promise<string | null> {
        await deps.initDB();
        const keys = await originKeysOf({ userId, orgId: await ownOrgOf(deps, userId) }, ref);
        const marks = keys.map((_, i) => `$${i + 2}`).join(', ');
        const [row] = await deps.rawGetAll(`SELECT f.document_id FROM studio_document_files f JOIN studio_documents d ON d.id = f.document_id
            WHERE d.user_id = $1 AND f.origin_key IN (${marks}) ORDER BY f.created_at LIMIT 1`, [userId, ...keys]);
        return row ? String(row.document_id) : null;
    }

    /**
     * Add a file to its owner's library (private, or filed into `projectId`, whose role the caller checked). Every
     * version is written first; the rows go in one transaction, and a failed one removes the bytes again.
     */
    async function addFile(input: AddFileInput): Promise<DocView> {
        await deps.initDB();
        checkVersions(deps, input.versions);
        const title = fileTitle(input.title, 'File');
        const place = await placeOf(deps, input);
        const documentRow: Row = { id: randomUUID(), user_id: input.userId, organization_id: place.org, project_id: place.projectId, visibility: 'private', sharing_audience: null };
        const context = await contextOf(documentRow);
        const fileKey = context ? newFileKey() : null;
        const originKey = input.originRef ? (await originKeysOf({ userId: input.userId, orgId: place.own }, input.originRef))[0] ?? null : null;
        const written = await putVersions(documentRow, input.versions, fileKey);
        try {
            await deps.withTransaction((client) => insertRows(client, documentRow, input, { title, fileKey, context, written, originKey }));
        } catch (e) {
            await removeObjects(written.map((w) => w.objectKey));
            if (isOriginClash(e)) throw deps.failure('This file is already in Documents.', 409, 'already_in_documents');
            throw e;
        }
        const doc = await reads.getFileDocument(String(documentRow.id), input.userId);
        if (!doc) throw deps.failure('The file could not be read back.', 500, 'file_unreadable');
        return doc;
    }

    return { addFile, findByOrigin, ...reads, ...makeFileWrites(deps, reads), ...makeFileList(deps) };
}

export type LibraryFiles = ReturnType<typeof makeLibraryFiles>;
