/**
 * The change routes of fields an app's live version reads (studio_app_field_changes, DDL in
 * ./restorePointsSchema.mts; the route itself is appStudio/goLive/fieldChangeRoute.mts). Every
 * query is keyed by the app id. `q` is the database it runs on. No row value is stored here: the
 * change names a type and rules only.
 *
 *   filling   the new field is in the model, kept current from the old one by a derive rule, and
 *             its backfill job runs (job_id)
 *   switched  the draft reads the new field; it goes live with the next publication (switched_version:
 *             the draft version the switch wrote, 0 when it changed no draft)
 *   done      the rule and the old field are gone (the old field's values are in a restore point)
 *   cancelled the route was stopped before the switch
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

type Obj = Record<string, unknown>;

export type ChangeStep = 'filling' | 'switched' | 'done' | 'cancelled';
export type FieldChangeRow = {
    id: string; appId: string; tableId: string; fromFieldId: string; toFieldId: string; ruleId: string;
    change: Obj; step: ChangeStep; jobId: string | null; createdBy: string | null;
    createdAt: string; updatedAt: string; switchedAt: string | null; doneAt: string | null;
    switchedVersion: number | null;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const json = (v: unknown): Obj => {
    const o = typeof v === 'string' ? JSON.parse(v) : v;
    return o && typeof o === 'object' && !Array.isArray(o) ? o as Obj : {};
};
const STEPS: readonly ChangeStep[] = ['filling', 'switched', 'done', 'cancelled'];

function toRow(r: Obj): FieldChangeRow {
    const step = STEPS.includes(r.step as ChangeStep) ? r.step as ChangeStep : 'filling';
    return {
        id: String(r.id), appId: String(r.app_id), tableId: String(r.table_id), fromFieldId: String(r.from_field_id), toFieldId: String(r.to_field_id),
        ruleId: String(r.rule_id), change: json(r.change), step, jobId: r.job_id === null || r.job_id === undefined ? null : String(r.job_id),
        createdBy: r.created_by === null || r.created_by === undefined ? null : String(r.created_by),
        createdAt: iso(r.created_at) ?? '', updatedAt: iso(r.updated_at) ?? '', switchedAt: iso(r.switched_at), doneAt: iso(r.done_at),
        switchedVersion: r.switched_version === null || r.switched_version === undefined ? null : Number(r.switched_version),
    };
}

export type NewChange = { id: string; appId: string; tableId: string; fromFieldId: string; toFieldId: string; ruleId: string; change: Obj; createdBy: string | null };

export async function insertChange(q: Queryable, c: NewChange): Promise<void> {
    await q.query(
        `INSERT INTO studio_app_field_changes (id, app_id, table_id, from_field_id, to_field_id, rule_id, change, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [c.id, c.appId, c.tableId, c.fromFieldId, c.toFieldId, c.ruleId, JSON.stringify(c.change), c.createdBy],
    );
}

/** The route of a field that is not over yet (filling or switched), or null. */
export async function openChangeOf(q: Queryable, appId: string, tableId: string, fieldId: string): Promise<FieldChangeRow | null> {
    const { rows } = await q.query(
        `SELECT * FROM studio_app_field_changes WHERE app_id = $1 AND table_id = $2 AND from_field_id = $3 AND step IN ('filling', 'switched')
          ORDER BY created_at DESC LIMIT 1`,
        [appId, tableId, fieldId],
    );
    return rows[0] ? toRow(rows[0]) : null;
}

/** The switched routes of an app: the check of a data model save lets their finish give the new field its rules. */
export async function switchedChanges(q: Queryable, appId: string): Promise<FieldChangeRow[]> {
    const { rows } = await q.query(`SELECT * FROM studio_app_field_changes WHERE app_id = $1 AND step = 'switched' ORDER BY created_at LIMIT 100`, [appId]);
    return rows.map(toRow);
}

export async function getChange(q: Queryable, appId: string, id: string): Promise<FieldChangeRow | null> {
    const { rows } = await q.query('SELECT * FROM studio_app_field_changes WHERE app_id = $1 AND id = $2', [appId, id]);
    return rows[0] ? toRow(rows[0]) : null;
}

/** The routes of an app, newest first. */
export async function listChanges(q: Queryable, appId: string): Promise<FieldChangeRow[]> {
    const { rows } = await q.query('SELECT * FROM studio_app_field_changes WHERE app_id = $1 ORDER BY created_at DESC LIMIT 100', [appId]);
    return rows.map(toRow);
}

/** Moves a route on, only from the step it is in (`from`): answers whether it moved. */
export async function moveChange(q: Queryable, appId: string, id: string, from: ChangeStep, to: ChangeStep): Promise<boolean> {
    const r = await q.query(
        `UPDATE studio_app_field_changes
            SET step = $4, updated_at = NOW(),
                switched_at = CASE WHEN $4 = 'switched' THEN NOW() ELSE switched_at END,
                done_at = CASE WHEN $4 IN ('done', 'cancelled') THEN NOW() ELSE done_at END
          WHERE app_id = $1 AND id = $2 AND step = $3`,
        [appId, id, from, to],
    );
    return (r.rowCount ?? 0) > 0;
}

/** Moves a filling route to switched and keeps the draft version the switch wrote (0: no draft change). */
export async function switchChange(q: Queryable, appId: string, id: string, switchedVersion: number): Promise<boolean> {
    const r = await q.query(
        `UPDATE studio_app_field_changes
            SET step = 'switched', updated_at = NOW(), switched_at = NOW(), switched_version = $3
          WHERE app_id = $1 AND id = $2 AND step = 'filling'`,
        [appId, id, switchedVersion],
    );
    return (r.rowCount ?? 0) > 0;
}

export async function setJob(q: Queryable, appId: string, id: string, jobId: string): Promise<void> {
    await q.query('UPDATE studio_app_field_changes SET job_id = $3, updated_at = NOW() WHERE app_id = $1 AND id = $2', [appId, id, jobId]);
}
