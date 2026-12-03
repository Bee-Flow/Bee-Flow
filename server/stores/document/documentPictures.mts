/**
 * The pictures of a designed document, kept apart from its markup: the body says `asset:img_…`, this table holds the
 * picture under that reference, per document. Every reader of the document sees its pictures (a render inlines them:
 * core/documents/pictures/inlinePictures.mts); nobody reaches a picture without reaching its document.
 *
 * The bytes are sealed like the body (stores/lib/documentCrypto.js, type `document-picture`, field `data`), in the
 * same transaction as the body: when a write seals the body under another key (encryption switched on, another tier)
 * every picture sealed otherwise, or stored in clear, is sealed again with it (`keep`); a sharing change seals them
 * again with the body (lib/documentSharingCrypto.js). A picture is stored once per document: by reference, and by the
 * sha-256 of what arrived and of what is kept. It goes with its document (a foreign key with ON DELETE CASCADE), and
 * a picture no revision places any more goes once the revisions that placed it are pruned (`pruneOrphanPictures`).
 *
 * Built by stores/documentStore.js (`makeDocumentPictures(deps)`):
 *   takeOut(documentId, writerId, updates, options)  the slots with their pictures taken out, before the size check
 *   keep(client, saved, taken)                       in the document's own transaction: the new pictures, the others
 *                                                    sealed like the body, and (past the limit) the orphans dropped
 * and on its own: readPictures(documentId, refIds) for a render, pruneOrphanPictures(query, documentId).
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
/** How a body or a picture is sealed: the scope and tier of its key, and whose it is. */
interface CryptoContext { scope?: string; tier?: string; orgId?: string | null; userId?: string }
interface DocumentCrypto {
    readingDb(db: unknown): Db;
    seal(value: string, resource: Record<string, unknown>, field: string, options?: { context?: CryptoContext | null }): Promise<unknown>;
    resourceOfDocument(doc: Record<string, unknown>): Record<string, unknown>;
}
type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;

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

/**
 * Drop the pictures of a document that neither its body and stylesheet nor any of its kept revisions place. When a
 * revision cannot be opened (a zero-knowledge key that is not loaded), nothing is dropped. Answers how many went.
 */
export async function pruneOrphanPictures(query: Query, documentId: string): Promise<number> {
    try {
        const texts = [
            ...await query('SELECT body_html, css FROM studio_documents WHERE id = $1', [documentId]),
            ...await query('SELECT body_html, css FROM studio_document_versions WHERE document_id = $1', [documentId]),
        ].map((r) => `${String(r.body_html ?? '')}\n${String(r.css ?? '')}`);
        const placed = new Set(refsIn(texts.join('\n')));
        const orphans = (await query('SELECT id, ref_id FROM studio_document_pictures WHERE document_id = $1', [documentId]))
            .filter((r) => !placed.has(String(r.ref_id))).map((r) => String(r.id));
        if (orphans.length > 0) await query('DELETE FROM studio_document_pictures WHERE id = ANY($1::text[])', [orphans]);
        return orphans.length;
    } catch (e) {
        log().warn('[DocumentPictures] pictures of a document not pruned:', e instanceof Error ? e.message : String(e));
        return 0;
    }
}

const sameContext = (a: CryptoContext | null | undefined, b: CryptoContext): boolean => !!a
    && (a.scope ?? null) === (b.scope ?? null) && (a.tier ?? null) === (b.tier ?? null)
    && (a.orgId ?? null) === (b.orgId ?? null) && (a.userId ?? null) === (b.userId ?? null);

/** How the document's body is sealed right now (read from its envelope in the caller's transaction), or null in clear. */
async function bodyContext(client: Client, documentId: string): Promise<CryptoContext | null> {
    const { rows } = await client.query(
        `SELECT CASE WHEN left(body_html, 1) = '{' THEN (body_html::jsonb) -> 'documentContext' END AS context FROM studio_documents WHERE id = $1`,
        [documentId],
    );
    const context = rows[0]?.context;
    return context && typeof context === 'object' ? context as CryptoContext : null;
}

const pictureResource = (resource: Record<string, unknown>, id: string): Record<string, unknown> => ({ ...resource, type: 'document-picture', id });

/**
 * Seal again, in the caller's transaction, every picture of the document that is not sealed the way its body is
 * (stored in clear before encryption was switched on, or under another tier or scope). Nothing when the body is in
 * clear: a picture never goes back to clear text.
 */
async function sealLikeBody(client: Client, saved: Record<string, unknown> & { id: string }, context: CryptoContext | null): Promise<number> {
    if (!context) return 0;
    const resource = crypto().resourceOfDocument(saved);
    const { rows } = await client.query(
        `SELECT id, CASE WHEN left(data, 1) = '{' THEN (data::jsonb) -> 'documentContext' END AS context FROM studio_document_pictures WHERE document_id = $1`,
        [saved.id],
    );
    const stale = rows.filter((r) => !sameContext(r.context as CryptoContext | null, context)).map((r) => String(r.id));
    for (const id of stale) {
        const { rows: [row] } = await client.query('SELECT id, data FROM studio_document_pictures WHERE id = $1 FOR UPDATE', [id]);
        if (!row) continue;
        const data = await crypto().seal(String(row.data), pictureResource(resource, id), 'data', { context });
        await client.query('UPDATE studio_document_pictures SET data = $2 WHERE id = $1', [id, data]);
    }
    return stale.length;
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

    /**
     * In the document's own transaction, after its row is written: the new pictures, every other one sealed the way
     * the body now is, and (once more pictures than the limit are no longer in the body) those no revision places.
     */
    async function keep(client: Client, saved: Record<string, unknown> & { id: string }, taken: Taken | null): Promise<void> {
        const context = await bodyContext(client, saved.id);
        await sealLikeBody(client, saved, context);
        if (!taken) return;
        const resource = crypto().resourceOfDocument(saved);
        for (const p of taken.add) {
            const id = randomUUID();
            const bytes = p.bytes.toString('base64');
            const data = context ? await crypto().seal(bytes, pictureResource(resource, id), 'data', { context }) : bytes;
            await client.query(
                `INSERT INTO studio_document_pictures (id, document_id, ref_id, sha256, source_sha256, mime_type, byte_size, width, height, data)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (document_id, ref_id) DO NOTHING`,
                [id, saved.id, p.refId, p.sha256, p.sourceSha256, p.mime, p.bytes.length, p.width, p.height, data],
            );
        }
        const limit = documentPictureLimits().pictures;
        const referenced = refsIn(`${String(saved.bodyHtml ?? '')}\n${String(saved.css ?? '')}`);
        const { rows } = await client.query(
            'SELECT COUNT(*)::int AS n FROM studio_document_pictures WHERE document_id = $1 AND NOT (ref_id = ANY($2::text[]))',
            [saved.id, referenced],
        );
        if (Number(rows[0]?.n ?? 0) > (Number.isFinite(limit) ? limit : 1000)) {
            await pruneOrphanPictures(async (sql, params) => (await client.query(sql, params)).rows, saved.id);
        }
    }

    return { takeOut, keep };
}
