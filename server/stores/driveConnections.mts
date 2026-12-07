/**
 * The folders people connected to the live folder view of Documents, on `drive_connections`
 * (stores/ddl/drive-connections-2026-12.js).
 *
 * Every read and write of one row names its owner and organisation in the WHERE: a row is only ever found for the
 * person who connected it, in the organisation it was connected in. The organisation-wide operations (the kill switch,
 * a removed shared location, the counts an administrator sees) take the organisation as their first argument and
 * nothing else can widen them.
 *
 * Caps (core/documents/drives/driveLimits.mts) are checked in the INSERT itself, so two connects at once cannot pass
 * them; 0 means no cap.
 *
 * The label and the Nextcloud path are sealed under the owner's encryption tier (./driveConnectionCrypto.mts): the
 * store takes and returns them in clear and keeps them sealed at rest. A row whose key is not available here (zero
 * knowledge without the owner's session) comes back `locked`, with no label and no path.
 */

import { createRequire } from 'node:module';
import { LOCKED, lookupKey, openField, realContentCrypto, sealFields, type ContentCrypto } from './driveConnectionCrypto.mts';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type DriveProvider = 'nextcloud' | 'onedrive';
export type DriveAccess = 'read' | 'read_write';
export type ConnectionKind = 'own' | 'location';

/** Where a connected folder is: a Nextcloud path in the person's own tree, or a OneDrive drive and item. */
export interface DriveTarget {
    path?: string;
    fileId?: string | null;
    driveId?: string;
    itemId?: string;
}

export interface DriveConnection {
    id: string;
    organizationId: string;
    userId: string;
    provider: DriveProvider;
    kind: ConnectionKind;
    locationId: string | null;
    /** Opaque ids, plus the Nextcloud path when the row could be opened. */
    target: DriveTarget;
    /** null when the row is locked. */
    label: string | null;
    access: DriveAccess;
    ncInstanceId: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    /** The owner's key is not available here: label and path are unavailable. */
    locked: boolean;
}

export interface NewConnection {
    id: string;
    organizationId: string;
    userId: string;
    provider: DriveProvider;
    kind: ConnectionKind;
    locationId: string | null;
    /** The Nextcloud path in clear here; the store seals it. */
    target: DriveTarget;
    label: string;
    access: DriveAccess;
    ncInstanceId: string | null;
}

export type CreateResult =
    | { created: DriveConnection }
    | { duplicate: DriveConnection }
    | { refused: 'user_cap' | 'org_cap' };

export interface DriveConnectionStore {
    create(row: NewConnection, caps: { maxPerUser: number; maxPerOrg: number }): Promise<CreateResult>;
    getForUser(id: string, userId: string, organizationId: string): Promise<DriveConnection | null>;
    listForUser(userId: string, organizationId: string): Promise<DriveConnection[]>;
    update(id: string, userId: string, organizationId: string, patch: { label?: string; access?: DriveAccess }): Promise<DriveConnection | null>;
    remove(id: string, userId: string, organizationId: string): Promise<DriveConnection | null>;
    removeForOrgProvider(organizationId: string, provider: DriveProvider): Promise<number>;
    removeForLocations(organizationId: string, provider: DriveProvider, locationIds: string[]): Promise<number>;
    countByLocation(organizationId: string, provider: DriveProvider): Promise<Record<string, number>>;
    countForUser(organizationId: string, userId: string): Promise<number>;
}

const COLUMNS = 'id, organization_id, user_id, provider, kind, location_id, target, target_path, label, access, nc_instance_id, created_at, updated_at';

function iso(v: unknown): string | null {
    if (v instanceof Date) return v.toISOString();
    return v == null ? null : String(v);
}

function targetOf(v: unknown): DriveTarget {
    const raw = typeof v === 'string' ? JSON.parse(v) as unknown : v;
    const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const out: DriveTarget = {};
    if (typeof t.fileId === 'string') out.fileId = t.fileId;
    if (typeof t.driveId === 'string') out.driveId = t.driveId;
    if (typeof t.itemId === 'string') out.itemId = t.itemId;
    return out;
}

async function rowOf(crypto: ContentCrypto, r: Record<string, unknown>): Promise<DriveConnection> {
    const id = String(r.id);
    const label = await openField(crypto, id, 'label', r.label);
    const path = await openField(crypto, id, 'target_path', r.target_path);
    const locked = label === LOCKED || path === LOCKED;
    const labelText = label === LOCKED ? null : label;
    const target = targetOf(r.target);
    if (!locked && typeof path === 'string') target.path = path;
    return {
        id,
        organizationId: String(r.organization_id),
        userId: String(r.user_id),
        provider: String(r.provider) as DriveProvider,
        kind: String(r.kind) as ConnectionKind,
        locationId: r.location_id == null ? null : String(r.location_id),
        target,
        label: locked ? null : labelText ?? '',
        access: String(r.access) === 'read_write' ? 'read_write' : 'read',
        ncInstanceId: r.nc_instance_id == null ? null : String(r.nc_instance_id),
        createdAt: iso(r.created_at),
        updatedAt: iso(r.updated_at),
        locked,
    };
}

async function countWhere(db: Queryable, sql: string, params: unknown[]): Promise<number> {
    const { rows } = await db.query(sql, params);
    return Number(rows[0]?.n) || 0;
}

/**
 * One statement: the row is written only while both caps still have room (0 = no cap), and a folder the person already
 * connected is left as it is; then the reason when nothing was written.
 */
async function createRow(db: Queryable, crypto: ContentCrypto, row: NewConnection, { maxPerUser, maxPerOrg }: { maxPerUser: number; maxPerOrg: number }): Promise<CreateResult> {
    const sealed = await sealFields(crypto, row, { label: row.label, path: row.provider === 'nextcloud' ? String(row.target.path ?? '') : null });
    const targetKey = await lookupKey(crypto, row, row.provider, row.target);
    const opaque: DriveTarget = row.provider === 'nextcloud' ? { fileId: row.target.fileId ?? null } : { driveId: row.target.driveId, itemId: row.target.itemId };
    const { rows } = await db.query(
        `INSERT INTO drive_connections (id, organization_id, user_id, provider, kind, location_id, target, target_path, target_key, label, access, nc_instance_id)
         SELECT $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12
          WHERE ($13::int = 0 OR (SELECT COUNT(*) FROM drive_connections WHERE user_id = $3 AND organization_id = $2) < $13::int)
            AND ($14::int = 0 OR (SELECT COUNT(*) FROM drive_connections WHERE organization_id = $2) < $14::int)
         ON CONFLICT (organization_id, user_id, provider, target_key) DO NOTHING
         RETURNING ${COLUMNS}`,
        [row.id, row.organizationId, row.userId, row.provider, row.kind, row.locationId, JSON.stringify(opaque),
            sealed.path ?? null, targetKey, sealed.label, row.access, row.ncInstanceId, maxPerUser, maxPerOrg],
    );
    if (rows[0]) return { created: await rowOf(crypto, rows[0]) };
    const existing = await db.query(
        `SELECT ${COLUMNS} FROM drive_connections WHERE user_id = $1 AND provider = $2 AND target_key = $3 AND organization_id = $4`,
        [row.userId, row.provider, targetKey, row.organizationId],
    );
    if (existing.rows[0]) return { duplicate: await rowOf(crypto, existing.rows[0]) };
    if (maxPerUser > 0) {
        const mine = await countWhere(db, 'SELECT COUNT(*)::int AS n FROM drive_connections WHERE user_id = $1 AND organization_id = $2', [row.userId, row.organizationId]);
        if (mine >= maxPerUser) return { refused: 'user_cap' };
    }
    return { refused: 'org_cap' };
}

export function makeDriveConnectionStore(db: Queryable, { ready = async () => {}, crypto = realContentCrypto() }: { ready?: () => Promise<unknown>; crypto?: ContentCrypto } = {}): DriveConnectionStore {
    const open = (r: Record<string, unknown> | undefined) => (r ? rowOf(crypto, r) : Promise.resolve(null));
    return {
        async create(row, caps) {
            await ready();
            return createRow(db, crypto, row, caps);
        },
        async getForUser(id, userId, organizationId) {
            await ready();
            const { rows } = await db.query(
                `SELECT ${COLUMNS} FROM drive_connections WHERE id = $1 AND user_id = $2 AND organization_id = $3`,
                [id, userId, organizationId],
            );
            return open(rows[0]);
        },
        async listForUser(userId, organizationId) {
            await ready();
            const { rows } = await db.query(
                `SELECT ${COLUMNS} FROM drive_connections WHERE user_id = $1 AND organization_id = $2 ORDER BY created_at, id`,
                [userId, organizationId],
            );
            return Promise.all(rows.map((r) => rowOf(crypto, r)));
        },
        async update(id, userId, organizationId, patch) {
            await ready();
            const label = patch.label === undefined ? null : (await sealFields(crypto, { id, userId, organizationId }, { label: patch.label })).label;
            const { rows } = await db.query(
                `UPDATE drive_connections
                    SET label = COALESCE($4, label), access = COALESCE($5, access), updated_at = NOW()
                  WHERE id = $1 AND user_id = $2 AND organization_id = $3
                  RETURNING ${COLUMNS}`,
                [id, userId, organizationId, label ?? null, patch.access ?? null],
            );
            return open(rows[0]);
        },
        async remove(id, userId, organizationId) {
            await ready();
            const { rows } = await db.query(
                `DELETE FROM drive_connections WHERE id = $1 AND user_id = $2 AND organization_id = $3 RETURNING ${COLUMNS}`,
                [id, userId, organizationId],
            );
            return open(rows[0]);
        },
        async removeForOrgProvider(organizationId, provider) {
            await ready();
            const { rowCount } = await db.query('DELETE FROM drive_connections WHERE organization_id = $1 AND provider = $2', [organizationId, provider]);
            return rowCount ?? 0;
        },
        async removeForLocations(organizationId, provider, locationIds) {
            await ready();
            if (locationIds.length === 0) return 0;
            const { rowCount } = await db.query(
                `DELETE FROM drive_connections WHERE organization_id = $1 AND provider = $2 AND kind = 'location' AND location_id = ANY($3::text[])`,
                [organizationId, provider, locationIds],
            );
            return rowCount ?? 0;
        },
        async countByLocation(organizationId, provider) {
            await ready();
            const { rows } = await db.query(
                `SELECT location_id, COUNT(DISTINCT user_id)::int AS n FROM drive_connections
                  WHERE organization_id = $1 AND provider = $2 AND kind = 'location' GROUP BY location_id`,
                [organizationId, provider],
            );
            const out: Record<string, number> = {};
            for (const r of rows) if (r.location_id != null) out[String(r.location_id)] = Number(r.n) || 0;
            return out;
        },
        async countForUser(organizationId, userId) {
            await ready();
            return countWhere(db, 'SELECT COUNT(*)::int AS n FROM drive_connections WHERE organization_id = $1 AND user_id = $2', [organizationId, userId]);
        },
    };
}

type RealDb = { pool: Queryable; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../db.js') as RealDb;

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('DriveConnectionStore', async () => {
    const { DRIVE_CONNECTIONS_DDL } = nodeRequire('./ddl/drive-connections-2026-12.js') as { DRIVE_CONNECTIONS_DDL: readonly string[] };
    const db = realDb();
    for (const sql of DRIVE_CONNECTIONS_DDL) await db.exec(sql);
});

let defaultStore: DriveConnectionStore | null = null;

/** The store on the server's pool. */
export function driveConnectionStore(): DriveConnectionStore {
    if (!defaultStore) defaultStore = makeDriveConnectionStore({ query: (sql, params) => realDb().pool.query(sql, params) }, { ready: initDB });
    return defaultStore;
}
