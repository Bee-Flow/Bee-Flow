/**
 * The restore points of the data model in the core database (studio_app_restore_points, DDL in
 * ./restorePointsSchema.mts). Every query is keyed by the app id. The functions take the database
 * they run on (`q`): the save's own transaction when a save makes or uses a point, the server's
 * database otherwise. The values of a point live in the app's schema (appStudio/goLive/restorePointRows.mts).
 */

import { createRequire } from 'node:module';

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

type Obj = Record<string, unknown>;

const nodeRequire = createRequire(import.meta.url);

/** The server's core database as a Queryable: the db module answers statements through `run`, it has no `query`. */
export function coreDb(): Queryable {
    const db = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; rowCount?: number | null }> };
    return { query: (sql, params) => db.run(sql, params ?? []) };
}

export type PointKind = 'fields' | 'table';

export type RestorePoint = {
    id: string; appId: string; tableId: string; tableKey: string; kind: PointKind;
    fields: Obj[]; tableDef: Obj | null; rows: number; modelVersion: number | null;
    createdAt: string; expiresAt: string | null; restoredAt: string | null;
};

export type NewPoint = {
    id: string; appId: string; tableId: string; tableKey: string; kind: PointKind;
    fields: Obj[]; tableDef?: Obj | null; rows: number; modelVersion: number | null; createdBy: string | null;
    /** Days it is kept; 0: until the app is gone. */
    days: number;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const json = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);

function toPoint(r: Obj): RestorePoint {
    const fields = json(r.fields);
    const def = json(r.table_def);
    return {
        id: String(r.id), appId: String(r.app_id), tableId: String(r.table_id), tableKey: String(r.table_key),
        kind: r.kind === 'table' ? 'table' : 'fields',
        fields: Array.isArray(fields) ? fields as Obj[] : [],
        tableDef: def && typeof def === 'object' && !Array.isArray(def) ? def as Obj : null,
        rows: Number(r.rows) || 0, modelVersion: r.model_version === null || r.model_version === undefined ? null : Number(r.model_version),
        createdAt: iso(r.created_at) ?? '', expiresAt: iso(r.expires_at), restoredAt: iso(r.restored_at),
    };
}

/** Points still to restore: not restored, not past their time. */
const OPEN = 'restored_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())';

export async function insertPoint(q: Queryable, p: NewPoint): Promise<void> {
    await q.query(
        `INSERT INTO studio_app_restore_points (id, app_id, table_id, table_key, kind, fields, table_def, rows, model_version, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, CASE WHEN $11::int > 0 THEN NOW() + ($11::int * INTERVAL '1 day') ELSE NULL END)`,
        [p.id, p.appId, p.tableId, p.tableKey, p.kind, JSON.stringify(p.fields), p.tableDef ? JSON.stringify(p.tableDef) : null, p.rows, p.modelVersion, p.createdBy, p.days],
    );
}

/** The open points of an app (of one table when given), newest first. */
export async function listOpenPoints(q: Queryable, appId: string, tableId?: string | null): Promise<RestorePoint[]> {
    const { rows } = await q.query(
        `SELECT * FROM studio_app_restore_points WHERE app_id = $1 AND ($2::text IS NULL OR table_id = $2) AND ${OPEN}
          ORDER BY created_at DESC, id DESC LIMIT 500`,
        [appId, tableId ?? null],
    );
    return rows.map(toPoint);
}

/** The newest open point that holds a field of a table. */
export async function pointOfField(q: Queryable, appId: string, tableId: string, fieldId: string): Promise<RestorePoint | null> {
    const { rows } = await q.query(
        `SELECT * FROM studio_app_restore_points
          WHERE app_id = $1 AND table_id = $2 AND kind = 'fields' AND ${OPEN}
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(fields) f WHERE f->>'id' = $3)
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [appId, tableId, fieldId],
    );
    return rows[0] ? toPoint(rows[0]) : null;
}

/** One open point of fields by its id, when it holds the field of the table (the table panel lists each point on its own). */
export async function fieldPointById(q: Queryable, appId: string, pointId: string, tableId: string, fieldId: string): Promise<RestorePoint | null> {
    const { rows } = await q.query(
        `SELECT * FROM studio_app_restore_points
          WHERE app_id = $1 AND id = $2 AND table_id = $3 AND kind = 'fields' AND ${OPEN}
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(fields) f WHERE f->>'id' = $4)`,
        [appId, pointId, tableId, fieldId],
    );
    return rows[0] ? toPoint(rows[0]) : null;
}

/** The newest open point of a removed table. */
export async function pointOfTable(q: Queryable, appId: string, tableId: string): Promise<RestorePoint | null> {
    const { rows } = await q.query(
        `SELECT * FROM studio_app_restore_points WHERE app_id = $1 AND table_id = $2 AND kind = 'table' AND ${OPEN}
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [appId, tableId],
    );
    return rows[0] ? toPoint(rows[0]) : null;
}

/** A field went back: it leaves the point; a point with no field left is restored. */
export async function markFieldRestored(q: Queryable, appId: string, pointId: string, fieldId: string): Promise<void> {
    await q.query(
        `UPDATE studio_app_restore_points
            SET fields = COALESCE((SELECT jsonb_agg(f) FROM jsonb_array_elements(fields) f WHERE f->>'id' <> $3), '[]'::jsonb)
          WHERE app_id = $1 AND id = $2`,
        [appId, pointId, fieldId],
    );
    await q.query(
        `UPDATE studio_app_restore_points SET restored_at = NOW() WHERE app_id = $1 AND id = $2 AND jsonb_array_length(fields) = 0`,
        [appId, pointId],
    );
}

export async function markPointRestored(q: Queryable, appId: string, pointId: string): Promise<void> {
    await q.query(`UPDATE studio_app_restore_points SET restored_at = NOW() WHERE app_id = $1 AND id = $2`, [appId, pointId]);
}

export type ExpiredPoint = { id: string; appId: string; ownerId: string; tableId: string };

/** Points past their time or restored, with the owner of their app (the purge reaches the app's schema as the owner). */
export async function finishedPoints(q: Queryable, limit: number): Promise<ExpiredPoint[]> {
    const { rows } = await q.query(
        `SELECT p.id, p.app_id, p.table_id, a.user_id FROM studio_app_restore_points p JOIN studio_apps a ON a.id = p.app_id
          WHERE p.restored_at IS NOT NULL OR (p.expires_at IS NOT NULL AND p.expires_at <= NOW())
          ORDER BY p.created_at LIMIT $1`,
        [limit],
    );
    return rows.map((r) => ({ id: String(r.id), appId: String(r.app_id), ownerId: String(r.user_id), tableId: String(r.table_id) }));
}

export async function deletePoints(q: Queryable, appId: string, ids: readonly string[]): Promise<number> {
    if (!ids.length) return 0;
    const r = await q.query(`DELETE FROM studio_app_restore_points WHERE app_id = $1 AND id = ANY($2::text[])`, [appId, [...ids]]);
    return r.rowCount ?? 0;
}
