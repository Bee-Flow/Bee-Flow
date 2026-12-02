/**
 * Images a member uploaded to a chat or had generated, as reusable assets with
 * a stable reference (`asset:<id>`): whose image it is, who may use it, and
 * the conversation it came from. The bytes stay where they are in storage
 * (users/<owner>/images/ or users/<owner>/uploads/); this table only points at
 * them.
 *
 * Rights are the owner's: every read takes the owner, and a row is only ever
 * made for a storage key under that owner's own folder. A document or a
 * template that uses the image embeds its own copy (core/media/imageAssetRefs.mts),
 * so the people a document is shared with see the picture without reaching
 * the owner's storage.
 *
 * An incognito chat registers nothing (its generated images are not stored).
 */

import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export const IMAGE_ASSETS_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS image_assets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        organization_id TEXT,
        conversation_id TEXT,
        origin TEXT NOT NULL,
        rights TEXT NOT NULL DEFAULT 'owner',
        storage_key TEXT NOT NULL UNIQUE,
        mime_type TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // "The member's recent images" and "the images of this conversation".
    `CREATE INDEX IF NOT EXISTS idx_image_assets_user ON image_assets (user_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_image_assets_conversation ON image_assets (conversation_id) WHERE conversation_id IS NOT NULL`,
]);

/** extracted: taken out of a file the person gave the chat (core/tools/extractFileImagesTool.mts). */
export type ImageOrigin = 'generated' | 'uploaded' | 'extracted';

export interface ImageAsset {
    id: string;
    /** What the AI and the document tools use: `asset:<id>`. */
    ref: string;
    userId: string;
    organizationId: string | null;
    conversationId: string | null;
    origin: ImageOrigin;
    /** Who may use it: only its owner. */
    rights: 'owner';
    storageKey: string;
    mimeType: string | null;
    createdAt: string;
}

export interface NewImageAsset {
    userId: string;
    organizationId?: string | null;
    conversationId?: string | null;
    origin: ImageOrigin;
    storageKey: string;
    mimeType?: string | null;
}

export interface ImageAssetStore {
    /** Register an image (idempotent per storage key); null when the key is not under the owner's own folder. */
    register(asset: NewImageAsset): Promise<ImageAsset | null>;
    /** One asset of its owner; null for anybody else's or an unknown id. */
    get(id: string, userId: string): Promise<ImageAsset | null>;
    /** The owner's images of one conversation, newest first. */
    listForConversation(userId: string, conversationId: string, limit: number): Promise<ImageAsset[]>;
    /** The owner's most recent images, newest first. */
    listRecent(userId: string, limit: number): Promise<ImageAsset[]>;
}

export const ASSET_REF_PREFIX = 'asset:';
const ID_PREFIX = 'img_';

/** The id inside a reference (`asset:img_…`), or null when the text is not one. */
export function assetIdOf(ref: unknown): string | null {
    if (typeof ref !== 'string') return null;
    const text = ref.trim();
    if (!text.startsWith(ASSET_REF_PREFIX + ID_PREFIX)) return null;
    const id = text.slice(ASSET_REF_PREFIX.length);
    if (id.length < 8 || id.length > 64) return null;
    for (const ch of id.slice(ID_PREFIX.length)) {
        if (!((ch >= 'a' && ch <= 'f') || (ch >= '0' && ch <= '9'))) return null;
    }
    return id;
}

/** True for a key in the owner's own storage folder, without a path trick. */
export function isOwnStorageKey(key: string, userId: string): boolean {
    if (!userId || !key.startsWith(`users/${userId}/`)) return false;
    return !key.includes('\\') && !key.includes('\0') && !key.split('/').some((seg) => seg === '..' || seg === '.');
}

const LIST_CAP = 50;
const cap = (n: number): number => Math.max(1, Math.min(LIST_CAP, Math.floor(n) || 1));
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function toAsset(row: Record<string, unknown>): ImageAsset {
    const id = String(row.id);
    const created = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? '');
    return {
        id, ref: ASSET_REF_PREFIX + id,
        userId: String(row.user_id),
        organizationId: textOrNull(row.organization_id),
        conversationId: textOrNull(row.conversation_id),
        origin: row.origin === 'uploaded' || row.origin === 'extracted' ? row.origin : 'generated',
        rights: 'owner',
        storageKey: String(row.storage_key),
        mimeType: textOrNull(row.mime_type),
        createdAt: created,
    };
}

const COLUMNS = 'id, user_id, organization_id, conversation_id, origin, storage_key, mime_type, created_at';

export function makeImageAssetStore(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}): ImageAssetStore {
    return {
        async register(asset) {
            if (!isOwnStorageKey(asset.storageKey, asset.userId)) return null;
            await ready();
            const id = ID_PREFIX + randomBytes(12).toString('hex');
            // A known key keeps its id and owner; it only learns its conversation when it had none.
            const { rows } = await db.query(
                `INSERT INTO image_assets (id, user_id, organization_id, conversation_id, origin, storage_key, mime_type)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (storage_key) DO UPDATE SET conversation_id = COALESCE(image_assets.conversation_id, EXCLUDED.conversation_id)
                 RETURNING ${COLUMNS}`,
                [id, asset.userId, asset.organizationId ?? null, asset.conversationId ?? null, asset.origin, asset.storageKey, asset.mimeType ?? null],
            );
            const row = rows[0];
            return row && String(row.user_id) === asset.userId ? toAsset(row) : null;
        },
        async get(id, userId) {
            await ready();
            const { rows } = await db.query(`SELECT ${COLUMNS} FROM image_assets WHERE id = $1 AND user_id = $2`, [id, userId]);
            return rows[0] ? toAsset(rows[0]) : null;
        },
        async listForConversation(userId, conversationId, limit) {
            await ready();
            const { rows } = await db.query(
                `SELECT ${COLUMNS} FROM image_assets WHERE user_id = $1 AND conversation_id = $2 ORDER BY created_at DESC LIMIT $3`,
                [userId, conversationId, cap(limit)],
            );
            return rows.map(toAsset);
        },
        async listRecent(userId, limit) {
            await ready();
            const { rows } = await db.query(
                `SELECT ${COLUMNS} FROM image_assets WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
                [userId, cap(limit)],
            );
            return rows.map(toAsset);
        },
    };
}

type RealDb = { pool: Queryable; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../db.js') as RealDb;

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('ImageAssetStore', async () => {
    const db = realDb();
    for (const sql of IMAGE_ASSETS_DDL) await db.exec(sql);
});

let defaultStore: ImageAssetStore | null = null;

/** The store on the server's pool. */
export function imageAssetStore(): ImageAssetStore {
    if (!defaultStore) defaultStore = makeImageAssetStore({ query: (sql, params) => realDb().pool.query(sql, params) }, { ready: initDB });
    return defaultStore;
}
