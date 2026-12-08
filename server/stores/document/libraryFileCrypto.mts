/**
 * How a library file is kept at rest. The file follows its document's encryption, as a body and its pictures do
 * (stores/lib/documentCrypto.js): sealed under the owner's key while it is private, under the organisation's key once
 * it is shared or filed into a project, in clear when the organisation has no encryption policy.
 *
 *   - The bytes are encrypted with the file's OWN data key (AES-256-GCM, a random key per file). That key is a sealed
 *     field of the file's row (`studio_document_files.file_key`, type `document-file`), so a sharing change seals the
 *     key again and never rewrites the bytes (`transition`).
 *   - The title and the origin (`title`, `origin`) and each version's facts (`meta`, type `document-file-version`) are
 *     sealed fields too.
 *   - The duplicate key of a version (`content_key`) is an HMAC-SHA256 under a key derived from the file's data key: the
 *     same bytes in two files have unrelated keys, and nobody without the data key learns anything from it. A file in
 *     clear has the plain sha-256.
 *   - A file stored in clear while the organisation had no policy stays in clear until its next write, which seals it
 *     (./libraryFiles.mts sealInClear): the same rule a body follows.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface CryptoContext { scope?: string; tier?: string; orgId?: string | null; userId?: string }
type Row = Record<string, unknown>;
export interface Client { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }> }
interface DocumentCrypto {
    writeContext(resource: Record<string, unknown>, forceShared?: boolean): Promise<CryptoContext | null>;
    keyFor(context: CryptoContext, type: string, id: string): Promise<Buffer>;
    sealFields(row: Row, resource: Record<string, unknown>, fields: Record<string, boolean>, context?: CryptoContext | null): Promise<Row>;
    openRow(row: Row): Promise<Row>;
}
interface SharingCrypto {
    resealRows(client: Client, target: { table: string; parentColumn: string; parentId: string; type: string; fields: Record<string, boolean> }, resource: Record<string, unknown>, context: CryptoContext | null): Promise<void>;
}

const documentCrypto = (): DocumentCrypto => nodeRequire('../lib/documentCrypto.js') as DocumentCrypto;

/** The sealed fields of a file's row and of a version's row. */
export const FILE_FIELDS: Readonly<Record<string, boolean>> = Object.freeze({ title: false, origin: true, file_key: false });
export const VERSION_FIELDS: Readonly<Record<string, boolean>> = Object.freeze({ meta: true });
export const FILE_TYPE = 'document-file';
export const VERSION_TYPE = 'document-file-version';

const MAGIC = Buffer.from('BFLF1');
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A new data key for a file, as stored (base64, before sealing). */
export const newFileKey = (): string => randomBytes(32).toString('base64');

function keyBytes(fileKey: string): Buffer {
    const key = Buffer.from(fileKey, 'base64');
    if (key.length !== 32) throw new Error('library file: the data key is not 32 bytes');
    return key;
}

/** Bytes encrypted under the file's data key, bound to the version row they belong to. */
export function encryptBytes(bytes: Buffer, fileKey: string, versionId: string): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', keyBytes(fileKey), iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(`bflf:${versionId}`));
    const ct = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ct]);
}

/** Whether stored bytes carry the encryption header. */
export const isEncrypted = (stored: Buffer): boolean => stored.length >= MAGIC.length + IV_BYTES + TAG_BYTES && stored.subarray(0, MAGIC.length).equals(MAGIC);

/** The plain bytes of a stored version. Throws when the bytes were changed or belong to another version. */
export function decryptBytes(stored: Buffer, fileKey: string, versionId: string): Buffer {
    if (!isEncrypted(stored)) throw new Error('library file: the stored bytes are not encrypted');
    const at = MAGIC.length;
    const decipher = createDecipheriv('aes-256-gcm', keyBytes(fileKey), stored.subarray(at, at + IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(`bflf:${versionId}`));
    decipher.setAuthTag(stored.subarray(at + IV_BYTES, at + IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(stored.subarray(at + IV_BYTES + TAG_BYTES)), decipher.final()]);
}

/** The duplicate key of a version: keyed under the file's data key, the plain sha-256 for a file in clear. */
export function contentKeyOf(bytes: Buffer, fileKey: string | null): string {
    if (!fileKey) return createHash('sha256').update(bytes).digest('hex');
    const key = Buffer.from(hkdfSync('sha256', keyBytes(fileKey), Buffer.from('beeflow:document-file:v1'), Buffer.from('content-key'), 32));
    return createHmac('sha256', key).update(bytes).digest('hex');
}

/** Where a file saved from a chat came from: the conversation, and the file's line in it (the name of its first file). */
export interface OriginRef { conversationId: string; line: string }

export const ORIGIN_LOOKUP_TYPE = 'document-file-origin';

/**
 * The keys a chat file saved to the library is found again by (one person, one conversation, one file line), newest
 * form first. Under an encryption policy a keyed HMAC under a key of the person's own (type `document-file-origin`),
 * so the column says nothing about the conversation or the file; in clear the plain sha-256 (the origin itself is in
 * clear then), which a lookup also tries under a policy, for a file saved before the policy was switched on.
 */
export async function originKeysOf(owner: { userId: string; orgId: string | null }, ref: OriginRef): Promise<string[]> {
    const text = [owner.userId, ref.conversationId, ref.line.trim().toLowerCase()].join('\u0000');
    const plain = `p:${createHash('sha256').update(text).digest('hex')}`;
    const crypto = documentCrypto();
    const resource = { type: ORIGIN_LOOKUP_TYPE, id: owner.userId, userId: owner.userId, organizationId: owner.orgId };
    const context = await crypto.writeContext(resource);
    if (!context) return [plain];
    const key = await crypto.keyFor(context, ORIGIN_LOOKUP_TYPE, owner.userId);
    return [`h:${createHmac('sha256', key).update(text).digest('hex')}`, plain];
}

/** The document a file belongs to, as the content crypto reads a resource. */
export function resourceOfRow(row: Row): Record<string, unknown> {
    return {
        type: 'document', id: row.id, userId: row.user_id, organizationId: row.organization_id, projectId: row.project_id,
        visibility: row.visibility, sharingAudience: row.sharing_audience,
    };
}

/**
 * The key a file of this document is sealed under now, or null when the organisation has no encryption policy.
 * `sealedWith`: the context the file is sealed under today (its row's), so a policy switched off never turns a sealed
 * file back into clear text (documentCrypto.writeContext keeps it).
 */
export async function contextOf(documentRow: Row, sealedWith?: unknown): Promise<CryptoContext | null> {
    const cryptoContext = sealedWith && typeof sealedWith === 'object' ? sealedWith : undefined;
    return documentCrypto().writeContext({ ...resourceOfRow(documentRow), ...(cryptoContext ? { cryptoContext } : {}) });
}

/** Seal the given fields of a file or version row under `context` (each row is its own resource, by its id). */
export async function sealFileFields(row: Row, documentRow: Row, type: string, context: CryptoContext | null): Promise<Row> {
    const fields = type === FILE_TYPE ? FILE_FIELDS : VERSION_FIELDS;
    const present = Object.fromEntries(Object.entries(fields).filter(([field]) => row[field] !== undefined));
    return documentCrypto().sealFields(row, { ...resourceOfRow(documentRow), type, id: row.id }, present, context);
}

/**
 * A sharing change of the document: the file's row and its versions' facts sealed again under the new key, in the
 * caller's transaction. The bytes stay as they are: their data key is what was sealed again.
 */
export async function transition(client: Client, documentRow: Row, resource: Record<string, unknown>, context: CryptoContext | null): Promise<void> {
    const id = String(documentRow.id);
    await resealVersions(client, id, resource, context);
    await sharingCrypto().resealRows(client, { table: 'studio_document_files', parentColumn: 'document_id', parentId: id, type: FILE_TYPE, fields: { ...FILE_FIELDS } }, resource, context);
    // A sealed file keeps no title in the plain name column.
    if (context) await client.query("UPDATE studio_documents SET name = '' WHERE id = $1", [id]);
}

const sharingCrypto = (): SharingCrypto => nodeRequire('../lib/resealRows.js') as SharingCrypto;

/** Every version's facts of a file sealed again under `context`, in the caller's transaction. */
export async function resealVersions(client: Client, documentId: string, resource: Record<string, unknown>, context: CryptoContext | null): Promise<void> {
    await sharingCrypto().resealRows(client, { table: 'studio_document_file_versions', parentColumn: 'document_id', parentId: documentId, type: VERSION_TYPE, fields: { ...VERSION_FIELDS } }, resource, context);
}
