/**
 * The pictures of a designed document, kept apart from its markup: the body says `asset:img_…`, this table holds the
 * picture under that reference, per document. Every reader of the document sees its pictures (a render inlines them:
 * core/documents/pictures/inlinePictures.mts); nobody reaches a picture without reaching its document.
 *
 * The bytes are sealed like the body (stores/lib/documentCrypto.js, type `document-picture`, field `data`) and sealed
 * again when the document's sharing changes (lib/documentSharingCrypto.js). A picture is stored once per document:
 * by reference, and by the sha-256 of what arrived and of what is kept.
 *
 * Built by stores/documentStore.js (`makeDocumentPictures(deps)`):
 *   takeOut(documentId, writerId, updates, options)  the slots with their pictures taken out, before the size check
 *   keep(client, saved, taken, writerId)             in the document's own transaction: the new pictures, and the
 *                                                    unreferenced ones beyond the newest few dropped
 * and on its own: readPictures(documentId, refIds) for a render.
 */

import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import type { KeptPicture, NewPicture, PictureFacts, PictureMeta, PictureSource } from '../../core/documents/pictures/preparePictures.mts';
import { assertSlotSizes, documentPictureLimits, MAX_CSS_BYTES, preparePictures, readImageFile, refsIn } from '../../core/documents/pictures/index.mts';

export { assertSlotSizes, documentPictureLimits, MAX_CSS_BYTES };

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface Db {
    getAll(sql: string, params?: unknown[]): Promise<Row[]>;
    getOne(sql: string, params?: unknown[]): Promise<Row | null | undefined>;
}
export interface Client { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }> }
interface DocumentCrypto {
    readingDb(db: unknown): Db;
    seal(value: string, resource: Record<string, unknown>, field: string): Promise<unknown>;
    resourceOfDocument(doc: Record<string, unknown>): Record<string, unknown>;
}

export const PICTURES_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_document_pictures (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES studio_documents(id) ON DELETE CASCADE,
        ref_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        source_sha256 TEXT,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        data TEXT NOT NULL,
        added_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (document_id, ref_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_studio_document_pictures_ref ON studio_document_pictures(ref_id)`,
]);

/** The document types whose markup is designed by hand or by the model (not a page, a presentation or a sheet). */
const DESIGNED = new Set(['invoice', 'quote', 'letter', 'report', 'security', 'document']);
export const holdsPictures = (docType: unknown): boolean => DESIGNED.has(typeof docType === 'string' && docType ? docType : 'document');

const crypto = (): DocumentCrypto => nodeRequire('../lib/documentCrypto') as DocumentCrypto;
const log = (): { warn(...args: unknown[]): void } => nodeRequire('../../telemetry/log');

/** Collaborators, resolved at call time so a test can replace them. */
export const seams = {
    db: (): Db => crypto().readingDb(nodeRequire('../../db')),
    /** One of the writer's own images (stores/imageAssets.mts), its original bytes; null for anybody else's. */
    ownImage: async (refId: string, userId: string): Promise<PictureSource | null> => {
        const assets = nodeRequire('../imageAssets.mts') as { imageAssetStore(): { get(id: string, u: string): Promise<{ storageKey: string } | null> }; isOwnStorageKey(k: string, u: string): boolean };
        const asset = userId ? await assets.imageAssetStore().get(refId, userId) : null;
        if (!asset || !assets.isOwnStorageKey(asset.storageKey, userId)) return null;
        return readImageFile(asset.storageKey);
    },
};

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** The pictures of one document by reference: their bytes and type. A picture whose bytes do not match its sha-256 is left out. */
export async function readPictures(documentId: string, refIds: readonly string[]): Promise<Map<string, KeptPicture>> {
    const out = new Map<string, KeptPicture>();
    if (!documentId || refIds.length === 0) return out;
    const rows = await seams.db().getAll(
        `SELECT id, ref_id, sha256, mime_type, width, height, data FROM studio_document_pictures WHERE document_id = $1 AND ref_id = ANY($2::text[])`,
        [documentId, [...refIds]],
    );
    for (const row of rows) {
        const bytes = Buffer.from(String(row.data ?? ''), 'base64');
        if (sha256(bytes) !== row.sha256) { log().warn('[DocumentPictures] a stored picture does not match its checksum; left out'); continue; }
        out.set(String(row.ref_id), { bytes, mime: String(row.mime_type), sha256: String(row.sha256), width: row.width == null ? null : Number(row.width), height: row.height == null ? null : Number(row.height) });
    }
    return out;
}

async function metaOf(documentId: string): Promise<PictureMeta[]> {
    const rows = await seams.db().getAll('SELECT ref_id, sha256, source_sha256 FROM studio_document_pictures WHERE document_id = $1', [documentId]);
    return rows.map((r) => ({ refId: String(r.ref_id), sha256: String(r.sha256), sourceSha256: r.source_sha256 ? String(r.source_sha256) : null }));
}

/** How many other documents holding a reference are tried before it counts as unknown. */
const ELSEWHERE_CANDIDATES = 5;

export interface Taken { add: NewPicture[]; facts: PictureFacts | null }
type Updates = Record<string, unknown> & { bodyHtml?: unknown; css?: unknown; docType?: unknown };
export interface TakeOutOptions {
    /** The document's type when the caller knows it (a new document); read from the row otherwise. */
    docType?: unknown;
    /** A new document: it has no pictures yet. */
    fresh?: boolean;
    /** Refuse an unknown or unusable picture instead of leaving it (the AI's document tools). */
    strict?: boolean;
}

export interface DocumentPicturesDeps {
    /** The document as this reader may see it, or null (stores/documentStore.getDocument: the same access rule). */
    getDocument(documentId: string, userId: string): Promise<unknown>;
}

export function makeDocumentPictures(deps: DocumentPicturesDeps) {
    /** The picture with this reference of another document the writer may read. */
    async function elsewhere(refId: string, documentId: string, writerId: string): Promise<KeptPicture | null> {
        const rows = await seams.db().getAll(
            `SELECT DISTINCT document_id FROM studio_document_pictures WHERE ref_id = $1 AND document_id <> $2 LIMIT ${ELSEWHERE_CANDIDATES}`,
            [refId, documentId],
        );
        for (const row of rows) {
            const id = String(row.document_id);
            if (!(await deps.getDocument(id, writerId))) continue;
            const found = (await readPictures(id, [refId])).get(refId);
            if (found) return found;
        }
        return null;
    }

    async function takeOut(documentId: string, writerId: string, updates: Updates, options: TakeOutOptions = {}): Promise<{ updates: Updates; taken: Taken | null; docType?: unknown }> {
        if (typeof updates.bodyHtml !== 'string' && typeof updates.css !== 'string') return { updates, taken: null };
        const docType = options.docType ?? (options.fresh ? undefined : (await seams.db().getOne('SELECT doc_type FROM studio_documents WHERE id = $1', [documentId]))?.doc_type);
        if ((!options.fresh && docType === undefined) || !holdsPictures(docType)) return { updates, taken: null, docType };
        const prepared = await preparePictures({ bodyHtml: updates.bodyHtml, css: updates.css, strict: options.strict }, {
            existing: () => (options.fresh ? Promise.resolve([]) : metaOf(documentId)),
            ownImage: (refId) => seams.ownImage(refId, writerId),
            otherDocument: (refId) => elsewhere(refId, documentId, writerId),
        });
        const next: Updates = { ...updates };
        if (prepared.bodyHtml !== undefined) next.bodyHtml = prepared.bodyHtml;
        if (prepared.css !== undefined) next.css = prepared.css;
        return { updates: next, taken: { add: prepared.add, facts: prepared.facts }, docType };
    }

    async function keep(client: Client, saved: Record<string, unknown> & { id: string }, taken: Taken | null, writerId: string | null): Promise<void> {
        if (!taken) return;
        const resource = crypto().resourceOfDocument(saved);
        for (const p of taken.add) {
            const id = randomUUID();
            const data = await crypto().seal(p.bytes.toString('base64'), { ...resource, type: 'document-picture', id }, 'data');
            await client.query(
                `INSERT INTO studio_document_pictures (id, document_id, ref_id, sha256, source_sha256, mime_type, byte_size, width, height, data, added_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (document_id, ref_id) DO NOTHING`,
                [id, saved.id, p.refId, p.sha256, p.sourceSha256, p.mime, p.bytes.length, p.width, p.height, data, writerId],
            );
        }
        // Kept for undo and restore: the unreferenced pictures up to the per-document limit, newest first.
        const limit = documentPictureLimits().pictures;
        const referenced = refsIn(`${String(saved.bodyHtml ?? '')}\n${String(saved.css ?? '')}`);
        await client.query(
            `DELETE FROM studio_document_pictures WHERE id IN (SELECT id FROM studio_document_pictures
                WHERE document_id = $1 AND NOT (ref_id = ANY($2::text[])) ORDER BY created_at DESC, id OFFSET $3)`,
            [saved.id, referenced, Number.isFinite(limit) ? limit : 1000],
        );
    }

    return { takeOut, keep };
}
