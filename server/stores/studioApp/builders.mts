/**
 * stores/studioApp/builders.mts: the app-builder role (studio_app_builders, DDL in
 * ./platformSchema.mts). A builder changes an app's screens, actions and data model objects next
 * to its owner; what only the owner may change waits for the owner (./pendingChanges.mts).
 *
 *   listBuilders   the builders of one app, oldest first
 *   isBuilder      whether a person builds this app
 *   addBuilder     add one (true when added, false when already there); someone removed before is a builder again
 *   removeBuilder  remove one (true when removed): the row stays, marked removed, so wasRemoved can say so
 *   wasRemoved     whether a person built this app and was taken off it (or left it)
 *   appsBuiltBy    the ids of the apps a person builds
 *
 * Every query is keyed by an app id the caller has ALREADY authorised. Plain TypeScript that
 * imports nothing: the database arrives as `db`, the init as `ready`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

export type BuilderRow = { userId: string; addedBy: string | null; addedAt: string | null };

const changed = (r: { rowCount?: number | null; affectedRows?: number }): number => r.rowCount ?? r.affectedRows ?? 0;
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));

export function makeBuilderStore(db: Queryable, opts: { ready?: () => Promise<unknown> } = {}) {
    const ready = opts.ready ?? (async () => undefined);

    async function listBuilders(appId: string): Promise<BuilderRow[]> {
        await ready();
        const { rows } = await db.query(
            `SELECT user_id, added_by, added_at FROM studio_app_builders WHERE app_id = $1 AND removed_at IS NULL ORDER BY added_at, user_id`, [appId]);
        return rows.map((r) => ({ userId: String(r.user_id), addedBy: typeof r.added_by === 'string' ? r.added_by : null, addedAt: iso(r.added_at) }));
    }

    async function isBuilder(appId: string, userId: string): Promise<boolean> {
        if (!appId || !userId) return false;
        await ready();
        const { rows } = await db.query(`SELECT 1 AS one FROM studio_app_builders WHERE app_id = $1 AND user_id = $2 AND removed_at IS NULL`, [appId, userId]);
        return rows.length > 0;
    }

    async function wasRemoved(appId: string, userId: string): Promise<boolean> {
        if (!appId || !userId) return false;
        await ready();
        const { rows } = await db.query(`SELECT 1 AS one FROM studio_app_builders WHERE app_id = $1 AND user_id = $2 AND removed_at IS NOT NULL`, [appId, userId]);
        return rows.length > 0;
    }

    async function addBuilder(appId: string, userId: string, addedBy: string): Promise<boolean> {
        await ready();
        const r = await db.query(
            `INSERT INTO studio_app_builders (app_id, user_id, added_by) VALUES ($1, $2, $3)
             ON CONFLICT (app_id, user_id) DO UPDATE SET removed_at = NULL, added_by = EXCLUDED.added_by, added_at = NOW()
             WHERE studio_app_builders.removed_at IS NOT NULL`,
            [appId, userId, addedBy]);
        return changed(r) > 0;
    }

    async function removeBuilder(appId: string, userId: string): Promise<boolean> {
        await ready();
        const r = await db.query(`UPDATE studio_app_builders SET removed_at = NOW() WHERE app_id = $1 AND user_id = $2 AND removed_at IS NULL`, [appId, userId]);
        return changed(r) > 0;
    }

    async function appsBuiltBy(userId: string): Promise<string[]> {
        await ready();
        const { rows } = await db.query(`SELECT app_id FROM studio_app_builders WHERE user_id = $1 AND removed_at IS NULL ORDER BY app_id`, [userId]);
        return rows.map((r) => String(r.app_id));
    }

    return { listBuilders, isBuilder, wasRemoved, addBuilder, removeBuilder, appsBuiltBy };
}

export type BuilderStore = ReturnType<typeof makeBuilderStore>;
