/**
 * Changing library files (./libraryFiles.mts): a new version (the AI's change, a restore), the same turn's version
 * stored again, a version taken back (undo), a new name. Each runs in one transaction that holds the document's
 * write lock (documentStore.lockForWrite): its owner, an editor it is shared with, a project editor. Anybody else
 * gets `read_only`, so a chat can keep the change as a copy of its own instead.
 *
 * Every write also seals what is still in clear when the organisation has an encryption policy now (`sealInClear`):
 * the bytes of every version under a new data key, the title, origin and facts under the document's key.
 * New bytes are written before the transaction commits and removed when it does not; the bytes a write replaced are
 * removed after it committed.
 */
import { randomUUID } from 'node:crypto';
import {
    contentKeyOf, contextOf, encryptBytes, FILE_TYPE, newFileKey, resealVersions, resourceOfRow, sealFileFields, VERSION_TYPE, type Client, type CryptoContext,
} from './libraryFileCrypto.mts';
import { readableFileName, withFormatExtension } from './libraryFileFormats.mts';
import { libraryFileKey, libraryFileUrl } from './libraryFileKeys.mts';
import { checkLibraryVersion } from './libraryFileLimits.mts';
import { putObject, removeObjects } from './libraryFileObjects.mts';
import { mayEditFile, type FileReads } from './libraryFileReads.mts';
import type { Actor, LibraryFileDeps, Row, VersionMeta } from './libraryFiles.mts';

export type WriteOutcome =
    | { status: 'written' | 'replaced' | 'unchanged'; documentId: string; version: number; storageKey: string; url: string; format: string; name: string }
    | { status: 'read_only' | 'not_found' };

export interface VersionInput {
    bytes: Buffer;
    format: string;
    meta: VersionMeta;
    /** The cap on versions (the chat's OFFICE_EDIT_MAX_VERSIONS; 0 = unlimited). */
    maxVersions: number;
    /** Store the bytes again under this version when it is still the newest and this person made it in this conversation. */
    replace?: { version: number; conversationId: string } | null;
    /** Compare against the head observed before applying an edit to the file's bytes. */
    expectedHeadKey?: string;
}

interface Open { row: Row; file: Row; versions: Row[]; context: CryptoContext | null; fileKey: string | null; userId: string }
interface Keys { created: string[]; replaced: string[] }

const actorOf = (actor: Actor): { userId: string; isAdmin?: boolean } => (typeof actor === 'string' ? { userId: actor } : actor);
const metaOf = (row: Row | undefined): VersionMeta | null => (row?.meta && typeof row.meta === 'object' ? row.meta as VersionMeta : null);

/** What every write needs: the store's own access rules and the reads of this module's sibling. */
interface Ctx { deps: LibraryFileDeps; reads: FileReads }
/** One write in progress: its transaction, the file it holds open, and the bytes it wrote and replaced. */
interface Job { client: Client; open: Open; keys: Keys }

const INSERT_VERSION = `INSERT INTO studio_document_file_versions (id, document_id, version, storage_key, format, size, content_key, meta, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;

/** Encrypt every version stored in clear under a new data key: new keys for the bytes, the old ones replaced. */
async function sealInClear(ctx: Ctx, job: Job, fileKey: string): Promise<void> {
    const { client, open, keys } = job;
    for (const version of open.versions) {
        const plain = await ctx.reads.fileBytesOf({ ...open.file, file_key: null }, version, 0);
        const objectKey = libraryFileKey(String(open.row.user_id), String(open.row.id), Number(version.version), String(version.format));
        await putObject(objectKey, encryptBytes(plain, fileKey, String(version.id)));
        keys.created.push(objectKey);
        await client.query('UPDATE studio_document_file_versions SET storage_key = $2, content_key = $3 WHERE id = $1', [version.id, objectKey, contentKeyOf(plain, fileKey)]);
        keys.replaced.push(String(version.storage_key));
        version.storage_key = objectKey;
    }
}

/** Read the file of a document whose row this transaction locked; with `keys`, also seal what is still in clear. */
async function openLocked(ctx: Ctx, client: Client, locked: { row: Row; userId: string; expectedHeadKey?: string }, keys: Keys | null): Promise<Open | { status: 'not_found' }> {
    const { row, userId } = locked;
    if (row.doc_type !== 'file') return { status: 'not_found' };
    if (row.archived === true) throw ctx.deps.failure('This file is archived. Bring it back from the archive first.', 409, 'file_archived');
    const documentId = String(row.id);
    const { rows: [file] } = await client.query('SELECT * FROM studio_document_files WHERE document_id = $1 FOR UPDATE', [documentId]);
    if (!file) return { status: 'not_found' };
    const { rows: versions } = await client.query('SELECT * FROM studio_document_file_versions WHERE document_id = $1 ORDER BY version', [documentId]);
    if (locked.expectedHeadKey && locked.expectedHeadKey !== versions.at(-1)?.storage_key) {
        throw ctx.deps.failure('This file has a newer version. Open the latest version and apply the change there.', 409, 'file_version_conflict');
    }
    const context = await contextOf(row, file._contentCryptoContext);
    const open: Open = { row, file, versions, context, fileKey: typeof file.file_key === 'string' && file.file_key ? file.file_key : null, userId };
    if (!open.fileKey && context && keys) {
        const fileKey = newFileKey();
        await sealInClear(ctx, { client, open, keys }, fileKey);
        open.fileKey = fileKey;
    }
    return open;
}

/** Lock the document for this writer and read its file; `read_only` for anybody who may not change it. */
async function openForWrite(job: { ctx: Ctx; client: Client; keys: Keys }, documentId: string, actor: Actor, expectedHeadKey?: string): Promise<Open | { status: 'read_only' | 'not_found' }> {
    const { ctx, client, keys } = job;
    const a = actorOf(actor);
    const locked = await ctx.deps.lockForWrite(client, documentId, a);
    if (!locked) return { status: 'read_only' };
    return openLocked(ctx, client, { row: locked.row, userId: a.userId, expectedHeadKey }, keys);
}

/** The file's row and the document's after a write: the current version, the title (sealed under today's key). */
async function finishWrite(client: Client, open: Open, after: { versionId: string; version: number; format: string; title?: string }): Promise<void> {
    const title = after.title ?? String(open.file.title ?? '');
    const sealed = await sealFileFields({ id: open.file.id, title, origin: open.file.origin ?? null, file_key: open.fileKey }, open.row, FILE_TYPE, open.context);
    await client.query('UPDATE studio_document_files SET title = $2, origin = $3, file_key = $4, format = $5, current_version = $6 WHERE id = $1',
        [open.file.id, sealed.title, JSON.stringify(sealed.origin), sealed.file_key, after.format, after.version]);
    // A new, empty file is an ordinary file from its first change or new name on (libraryFileList holdBlank); one held out
    // of the list before blank files were listed at once shows up now.
    await client.query(`UPDATE studio_documents SET name = $2, version_id = $3, updated_by = $4, updated_at = NOW(),
        hidden_from_list = CASE WHEN copy_of LIKE 'blank:%' THEN false ELSE hidden_from_list END,
        copy_of = CASE WHEN copy_of LIKE 'blank:%' THEN NULL ELSE copy_of END WHERE id = $1`,
    [open.row.id, open.context ? '' : title.slice(0, 200), after.versionId, open.userId]);
    if (open.context) await resealVersions(client, String(open.row.id), resourceOfRow(open.row), open.context);
}

/** What a write answers: the version, and the file's name as it now reads (a first change may have named it). */
function outcome(status: 'written' | 'replaced' | 'unchanged', open: Open, version: Row, name?: string): WriteOutcome {
    const id = String(open.row.id);
    return {
        status, documentId: id, version: Number(version.version), storageKey: String(version.storage_key), url: libraryFileUrl(id, Number(version.version)),
        format: String(version.format), name: name ?? String(open.file.title ?? ''),
    };
}

/** May this write store its bytes again under the newest version (the same turn's change, by the same person)? */
function replaceable(newest: Row, input: Pick<VersionInput, 'replace' | 'meta'>, userId: string): boolean {
    const replace = input.replace;
    if (!replace || Number(newest.version) !== replace.version || Number(newest.version) < 2) return false;
    return newest.created_by === userId && replace.conversationId === input.meta.conversationId && metaOf(newest)?.conversationId === replace.conversationId;
}

/** Write the bytes of a version (encrypted when the file is) and its row. */
async function insertVersion(job: Job, input: VersionInput, version: number): Promise<{ id: string; objectKey: string }> {
    const { client, open, keys } = job;
    const id = randomUUID();
    const objectKey = libraryFileKey(String(open.row.user_id), String(open.row.id), version, input.format);
    await putObject(objectKey, open.fileKey ? encryptBytes(input.bytes, open.fileKey, id) : input.bytes);
    keys.created.push(objectKey);
    const row = await sealFileFields({ id, meta: input.meta }, open.row, VERSION_TYPE, open.context);
    await client.query(INSERT_VERSION, [id, open.row.id, version, objectKey, input.format, input.bytes.length, contentKeyOf(input.bytes, open.fileKey), JSON.stringify(row.meta), open.userId]);
    return { id, objectKey };
}

/**
 * A new, empty file ("New" → Word, still marked as such: libraryFileList holdBlank) is named by its first change:
 * the name the chat gave that version (office_edit saveAs), when it gave one, as a person writes it (no slug). Its
 * person had no chance to name it yet.
 */
function firstName(open: Open, input: VersionInput): { title?: string } {
    const name = typeof input.meta.name === 'string' ? readableFileName(input.meta.name) : '';
    if (!String(open.row.copy_of ?? '').startsWith('blank:') || !name) return {};
    const title = withFormatExtension(name.slice(0, 390), input.format);
    return title.toLowerCase() === String(open.file.title ?? '').toLowerCase() ? {} : { title };
}

async function writeVersion(ctx: Ctx, job: Job, input: VersionInput): Promise<WriteOutcome> {
    const { client, open, keys } = job;
    const newest = open.versions[open.versions.length - 1];
    const replacing = !!newest && replaceable(newest, input, open.userId);
    if (!replacing && newest && newest.content_key === contentKeyOf(input.bytes, open.fileKey)) return outcome('unchanged', open, newest);
    const latest = Number(newest?.version) || 0;
    if (!replacing && input.maxVersions > 0 && latest > input.maxVersions) {
        throw ctx.deps.failure('This file already has the most versions that are kept for one file.', 409, 'too_many_versions');
    }
    if (replacing && newest) {
        await client.query('DELETE FROM studio_document_file_versions WHERE id = $1', [newest.id]);
        keys.replaced.push(String(newest.storage_key));
    }
    const version = replacing ? latest : latest + 1;
    const stored = await insertVersion(job, input, version);
    const named = firstName(open, input);
    await finishWrite(client, open, { versionId: stored.id, version, format: input.format, ...named });
    return outcome(replacing ? 'replaced' : 'written', open, { version, storage_key: stored.objectKey, format: input.format }, named.title);
}

/** Run a write in one transaction; the bytes it wrote go when it fails, the bytes it replaced when it succeeds. */
async function inWrite<T>(deps: LibraryFileDeps, work: (client: Client, keys: Keys) => Promise<T>): Promise<T> {
    await deps.initDB();
    const keys: Keys = { created: [], replaced: [] };
    let result: T;
    try {
        result = await deps.withTransaction((client) => work(client, keys));
    } catch (e) {
        await removeObjects(keys.created);
        throw e;
    }
    await removeObjects(keys.replaced);
    return result;
}

/** Take back the newest version when this person made it in this conversation; the version newest again, or null. */
async function dropNewest(job: Job, wanted: { version: number; conversationId: string }): Promise<number | null> {
    const { client, open, keys } = job;
    const newest = open.versions[open.versions.length - 1];
    const before = open.versions[open.versions.length - 2];
    if (!newest || !before || !replaceable(newest, { replace: wanted, meta: { by: 'edit', conversationId: wanted.conversationId } }, open.userId)) return null;
    await client.query('DELETE FROM studio_document_file_versions WHERE id = $1', [newest.id]);
    keys.replaced.push(String(newest.storage_key));
    await finishWrite(client, open, { versionId: String(before.id), version: Number(before.version), format: String(before.format) });
    return Number(before.version);
}

const FIXED_KEYS = ['bodyHtml', 'css', 'settings', 'kind', 'visibility', 'description'];

/**
 * A document PATCH on a file (routes/studioDocuments.js PATCH /:id), inside documentStore.updateDocument's own
 * transaction and lock: a new name is a rename; anything else a file does not have (a body, a stylesheet, settings,
 * another type or kind) is refused. Answers the document as it now reads.
 */
async function patchFromDocument(ctx: Ctx, job: { client: Client; row: Row; userId: string }, updates: Record<string, unknown>, current: Record<string, unknown>): Promise<Record<string, unknown>> {
    const refused = FIXED_KEYS.filter((k) => updates[k] !== undefined && JSON.stringify(updates[k]) !== JSON.stringify(current[k]));
    if (updates.docType !== undefined && updates.docType !== 'file') refused.push('docType');
    if (refused.length) throw ctx.deps.failure('A file in Documents changes through its versions; only its name can be changed here.', 422, 'file_fixed');
    const open = await openLocked(ctx, job.client, { row: job.row, userId: job.userId }, null);
    if ('status' in open) return current;
    if (typeof updates.name !== 'string' || !updates.name.trim()) return { ...current, name: String(open.file.title ?? '') };
    const newest = open.versions[open.versions.length - 1] as Row;
    // A file keeps its extension: a name typed without it gets the format's (the download is named after the title).
    const title = withFormatExtension(updates.name.trim().slice(0, 390), String(newest.format));
    await finishWrite(job.client, open, { versionId: String(newest.id), version: Number(newest.version), format: String(newest.format), title });
    return { ...current, name: title };
}

export function makeFileWrites(deps: LibraryFileDeps, reads: FileReads) {
    const ctx: Ctx = { deps, reads };

    /**
     * A new version of a library file: the next number, whoever makes it (or this turn's version stored again, with
     * `replace`). Identical bytes make no version. `read_only` for a reader of the file, `not_found` for anybody else.
     * The bytes of somebody who may edit it are held to what a file added is held to (libraryFileLimits
     * checkLibraryVersion), on every way in.
     */
    async function addVersion(documentId: string, actor: Actor, input: VersionInput): Promise<WriteOutcome> {
        const doc = await deps.getDocument(documentId, actor);
        if (!doc || doc.docType !== 'file') return { status: 'not_found' };
        // A reader is told read_only first: their change is kept as a copy in their chat, whatever Documents keeps.
        if (!mayEditFile(doc, actorOf(actor).userId)) return { status: 'read_only' };
        checkLibraryVersion(deps.failure, input);
        return inWrite(deps, async (client, keys) => {
            const open = await openForWrite({ ctx, client, keys }, documentId, actor, input.expectedHeadKey);
            return 'status' in open ? open : writeVersion(ctx, { client, open, keys }, input);
        });
    }

    /** A version brought back as the newest (its bytes stored again as the next version). */
    async function restoreFileVersion(documentId: string, actor: Actor, from: number, maxVersions: number): Promise<WriteOutcome> {
        const source = await reads.readVersion(documentId, actor, from);
        if (!source) return { status: 'not_found' };
        return addVersion(documentId, actor, { bytes: source.bytes, format: source.format, meta: { by: 'restore', from }, maxVersions });
    }

    /** Take back the newest version (an undo in the chat): only the one this person made in this conversation, never version 1. */
    const dropVersion = (documentId: string, actor: Actor, wanted: { version: number; conversationId: string }): Promise<number | null> => inWrite(deps, async (client, keys) => {
        const open = await openForWrite({ ctx, client, keys }, documentId, actor);
        return 'status' in open ? null : dropNewest({ client, open, keys }, wanted);
    });

    return {
        addVersion, restoreFileVersion, dropVersion,
        patchFromDocument: (client: Client, locked: { row: Row }, actor: { userId: string }, updates: Record<string, unknown>, current: Record<string, unknown>) =>
            patchFromDocument(ctx, { client, row: locked.row, userId: actor.userId }, updates, current),
    };
}
