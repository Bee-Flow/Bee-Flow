/**
 * stores/studioAppData/dataModelVersions.mts: every save of an app's data model, to look back and
 * to put an earlier model back (studio_app_data_model_versions, DDL in ./dataModelHistorySchema.mts).
 * The publish snapshot keeps the model of each publication; this keeps every save in between.
 *
 *   recordModelVersion   in the save's own transaction (./dataModel.js): the saved model, and the
 *                        model before it when the app has no history yet, then the oldest rows
 *                        beyond STUDIO_APP_DATA_MODEL_MAX_VERSIONS (default 200, 0 = keep every one)
 *   listModelVersions    newest first, without the models
 *   getModelVersion      one version with its model
 *   modelVersionsSince   the saves after a moment (a publication), oldest first, with their models
 *
 * Every query is keyed by an app id the caller has ALREADY authorised. The database (or the save's
 * transaction) arrives as `q`.
 */

import { randomUUID } from 'node:crypto';
import { envInt } from '../../utils/envNumber.mts';

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export const MAX_VERSIONS_ENV = 'STUDIO_APP_DATA_MODEL_MAX_VERSIONS';
export const MAX_VERSIONS_DEFAULT = 200;

/** How many saves an app keeps; 0 keeps every one. */
export function maxModelVersions(): number {
    return envInt(MAX_VERSIONS_ENV, MAX_VERSIONS_DEFAULT, { min: 0 });
}

export type HistoryInput = { actorId?: string | null; restoredFrom?: number | null };
export type RecordEntry = { appId: string; version: number; model: unknown; previousModel: unknown; previousVersion: number; history?: HistoryInput | null };
export type ModelVersionMeta = { version: number; summary: string | null; restoredFrom: number | null; createdBy: string | null; createdAt: string | null };
export type ModelVersion = ModelVersionMeta & { model: unknown };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** The objects a summary speaks of: tables and connections by id, and the access settings as one. */
function objectsOf(model: unknown): Map<string, { label: string; json: string }> {
    const m = isObj(model) ? model : {};
    const out = new Map<string, { label: string; json: string }>();
    out.set('access', { label: 'Roles and access', json: stable([m.roles, m.roleMapping, m.directory]) });
    for (const [list, word] of [['tables', 'Table'], ['connectors', 'Connection']] as const) {
        for (const o of Array.isArray(m[list]) ? m[list] as unknown[] : []) {
            if (isObj(o) && typeof o.id === 'string') out.set(`${list}:${o.id}`, { label: `${word} ${String(o.name || o.key || o.id)}`, json: stable(o) });
        }
    }
    return out;
}

/** One line on what changed between two models, for the history list ("Table orders changed; ..."). */
export function summarizeModelChange(before: unknown, after: unknown): string {
    const was = objectsOf(before);
    const now = objectsOf(after);
    const words: string[] = [];
    for (const [id, o] of now) {
        if (!was.has(id)) words.push(`${o.label} added`);
        else if (was.get(id)?.json !== o.json) words.push(`${o.label} changed`);
    }
    for (const [id, o] of was) if (!now.has(id)) words.push(`${o.label} removed`);
    const line = words.slice(0, 6).join('; ') + (words.length > 6 ? `; and ${words.length - 6} more` : '');
    return line || 'No change to tables, connections or access';
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const parsed = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);

function toMeta(r: Record<string, unknown>): ModelVersionMeta {
    return {
        version: Number(r.version), summary: typeof r.summary === 'string' ? r.summary : null,
        restoredFrom: r.restored_from === null || r.restored_from === undefined ? null : Number(r.restored_from),
        createdBy: typeof r.created_by === 'string' ? r.created_by : null, createdAt: iso(r.created_at),
    };
}

type VersionRow = { appId: string; version: number; model: unknown; summary: string; actorId: string | null; restoredFrom: number | null };

async function insert(q: Queryable, row: VersionRow): Promise<void> {
    await q.query(
        `INSERT INTO studio_app_data_model_versions (id, app_id, version, model, summary, restored_from, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
        [`dmv_${randomUUID()}`, row.appId, row.version, JSON.stringify(row.model ?? {}), row.summary.slice(0, 500), row.restoredFrom, row.actorId]);
}

export async function recordModelVersion(q: Queryable, entry: RecordEntry, max: number = maxModelVersions()): Promise<void> {
    const { appId, version, model, previousModel, previousVersion } = entry;
    const actorId = entry.history?.actorId ?? null;
    const restoredFrom = entry.history?.restoredFrom ?? null;
    if (previousVersion > 0) {
        const { rows } = await q.query(`SELECT 1 AS one FROM studio_app_data_model_versions WHERE app_id = $1 LIMIT 1`, [appId]);
        if (!rows.length) {
            await insert(q, { appId, version: previousVersion, model: previousModel, summary: 'The data model before its history was kept', actorId: null, restoredFrom: null });
        }
    }
    const summary = restoredFrom !== null ? `Version ${restoredFrom} put back` : summarizeModelChange(previousModel, model);
    await insert(q, { appId, version, model, summary, actorId, restoredFrom });
    if (max > 0) {
        await q.query(
            `DELETE FROM studio_app_data_model_versions WHERE app_id = $1 AND id IN (
                SELECT id FROM studio_app_data_model_versions WHERE app_id = $1 ORDER BY version DESC, created_at DESC OFFSET $2)`,
            [appId, max]);
    }
}

export async function listModelVersions(q: Queryable, appId: string, limit = 100): Promise<ModelVersionMeta[]> {
    const { rows } = await q.query(
        `SELECT version, summary, restored_from, created_by, created_at FROM studio_app_data_model_versions
          WHERE app_id = $1 ORDER BY version DESC, created_at DESC LIMIT $2`, [appId, Math.max(1, Math.min(limit, 500))]);
    return rows.map(toMeta);
}

export async function getModelVersion(q: Queryable, appId: string, version: number): Promise<ModelVersion | null> {
    const { rows } = await q.query(
        `SELECT version, model, summary, restored_from, created_by, created_at FROM studio_app_data_model_versions
          WHERE app_id = $1 AND version = $2 ORDER BY created_at DESC LIMIT 1`, [appId, version]);
    return rows[0] ? { ...toMeta(rows[0]), model: parsed(rows[0].model) } : null;
}

/** The newest `limit` saves made after `since` (an ISO time), oldest first, each with its model. */
export async function modelVersionsSince(q: Queryable, appId: string, since: string, limit = 200): Promise<ModelVersion[]> {
    const { rows } = await q.query(
        `SELECT version, model, summary, restored_from, created_by, created_at FROM studio_app_data_model_versions
          WHERE app_id = $1 AND created_at > $2 ORDER BY version DESC, created_at DESC LIMIT $3`,
        [appId, since, Math.max(1, Math.min(limit, 500))]);
    return rows.map((r) => ({ ...toMeta(r), model: parsed(r.model) })).reverse();
}
