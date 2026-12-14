/**
 * RESTORE POINTS of the data model. A save that removes a column or a table copies its values into
 * the app's own schema first (`_bf_removed_<tableId>`, ./restorePointRows.mts), in the save's own
 * transaction and before the plan drops anything, and records the point in the core database
 * (stores/studioAppData/restorePointStore.mts): the removed field descriptors, or the whole table
 * descriptor, and how many rows had a value. A save that rolls back leaves no point behind.
 *
 *   removalsOf          what a save removes: columns of tables that stay, and whole tables
 *   createRestorePoints the copies and the points (./migrationGuard.mts calls it before the plan)
 *   fillRestored        a save that puts a removed field or table back: the values go back in the
 *                       same transaction, after the plan made the column or the table again
 *   restore*Plan        what "Restore" asks of the save (./restorePlans.mts, re-exported here)
 *   purgeRestorePoints  points past STUDIO_APP_RESTORE_POINT_DAYS (30; 0: kept until the app is
 *                       gone) and restored ones leave the app's schema and the core database
 *
 * The restore tables are a registered copy of the warehouse erase register (warehouse/erase.mts):
 * an erased source key leaves them too, and they count in the quota function of the app's schema
 * (warehouse/quota.mts counts every `_bf_*` table). Postgres only: a server that keeps app data on
 * SQLite removes columns as before.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { forgetTriggerDdl, restoreTableDdl, restoreTableName } from './restorePointRows.mts';
import { qualified, quoteIdent, tableExists } from './rowGuard.mts';
import type { Queryable } from './rowGuard.mts';
import { CLEARED_KEY, POSITION_KEY, SUBJECT_KEY } from './restorePlans.mts';

export { CLEARED_KEY, SUBJECT_KEY, restoreFieldPlan, restoreTablePlan, fieldOfPoint } from './restorePlans.mts';
export type { RestorePlan } from './restorePlans.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
export type ModelField = Obj & { id: string; key: string; type?: string };
export type ModelTable = Obj & { id: string; key: string; fields: ModelField[]; source?: unknown; layer?: unknown };

/** STUDIO_APP_RESTORE_POINT_DAYS: how long a restore point is kept (0: until the app is gone). */
export function restorePointDays(): number {
    return envInt('STUDIO_APP_RESTORE_POINT_DAYS', 30, { min: 0 });
}

/** The app's Postgres schema (stores/studioAppDbStore.js names it so). */
export const appSchemaOf = (appId: string): string => `app_${appId}`;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function tablesOf(model: unknown): ModelTable[] {
    const list = isObj(model) && Array.isArray(model.tables) ? model.tables : [];
    return list.filter((t): t is ModelTable => isObj(t) && typeof t.id === 'string' && typeof t.key === 'string')
        .map((t) => ({ ...t, fields: (Array.isArray(t.fields) ? t.fields : []).filter((f): f is ModelField => isObj(f) && typeof f.id === 'string' && typeof f.key === 'string') }));
}

const store = () => nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts');
const ddl = () => nodeRequire('../../core/dataEngine/dataModel/ddl') as { isAlterPhysical: (f: unknown) => boolean };
const isPhysical = (t: ModelTable): boolean => t.source === undefined || t.source === null;
const isRaw = (t: ModelTable): boolean => t.layer === 'raw';
/** A model table keeps no restore point: its refresh builds it again from its raw tables, and no copy of it outlives an erase. */
const isModel = (t: ModelTable): boolean => t.layer === 'model';

export type Removals = { columns: Array<{ table: ModelTable; fields: ModelField[] }>; tables: ModelTable[] };
const withoutModelTables = (r: Removals): Removals => ({ columns: r.columns.filter((c) => !isModel(c.table)), tables: r.tables.filter((t) => !isModel(t)) });

/** A field whose new type cannot hold some of its values: they are cleared, `bad` picks those rows (over the old column). */
export type Retyped = { table: ModelTable; field: ModelField; to: string; bad: string };

const conversions = () => nodeRequire('../../core/dataEngine/dataModel/fieldConversion.mts') as typeof import('../../core/dataEngine/dataModel/fieldConversion.mts');

/**
 * The fields of a save from `current` to `next` whose type changes so that some values may not fit
 * (text to number, text to a choice): a save that clears those values keeps them in a restore point
 * first, the way a removed field keeps its values.
 */
export function retypedOf(current: unknown, next: unknown): Retyped[] {
    const after = new Map(tablesOf(next).map((t) => [t.id, t]));
    const out: Retyped[] = [];
    for (const t of tablesOf(current)) {
        const nt = after.get(t.id);
        if (!nt || !isPhysical(t) || !isPhysical(nt)) continue;
        const now = new Map(nt.fields.map((f) => [f.id, f]));
        for (const f of t.fields) {
            const nf = now.get(f.id);
            const conv = nf && ddl().isAlterPhysical(f) ? conversions().fieldConversion(f, nf) : null;
            const bad = conv?.safe && nf ? conversions().unconvertibleWhere(conv, f.key, nf, 'pg') : null;
            // The type as the person picked it: a whole number is its own kind (logicalType).
            if (nf && bad) out.push({ table: t, field: f, to: conversions().logicalType(nf), bad });
        }
    }
    return out;
}

/** What a save from `current` to `next` removes (diffed by id): columns of tables that stay, and tables. */
export function removalsOf(current: unknown, next: unknown): Removals {
    const after = new Map(tablesOf(next).map((t) => [t.id, t]));
    const out: Removals = { columns: [], tables: [] };
    for (const t of tablesOf(current)) {
        if (!isPhysical(t)) continue;
        const nt = after.get(t.id);
        if (!nt) { out.tables.push(t); continue; }
        if (!isPhysical(nt)) continue;
        const kept = new Set(nt.fields.map((f) => f.id));
        const gone = t.fields.filter((f) => !kept.has(f.id) && ddl().isAlterPhysical(f));
        if (gone.length) out.columns.push({ table: t, fields: gone });
    }
    return out;
}

async function columnsOf(client: Queryable, schema: string, table: string): Promise<Set<string>> {
    const { rows } = await client.query(
        `SELECT a.attname AS name FROM pg_attribute a WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped`,
        [qualified(schema, table)],
    );
    return new Set(rows.map((r) => String(r.name)));
}

/** Pairs of jsonb_build_object per statement (it takes at most 100 arguments). */
const PAIRS_PER_STATEMENT = 50;

const sqlText = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/** Where one restore point copies to: the app table, its restore table, and whether rows carry a source key. */
type CopyTarget = { client: Queryable; schema: string; pointId: string; table: ModelTable; keyed: boolean };

async function copyColumns(c: CopyTarget, fields: ModelField[]): Promise<void> {
    const ref = qualified(c.schema, c.table.key);
    const target = qualified(c.schema, restoreTableName(c.table.id));
    const rowKey = c.keyed ? '"_bf_key"::text' : 'NULL';
    for (let i = 0; i < fields.length; i += PAIRS_PER_STATEMENT) {
        const part = fields.slice(i, i + PAIRS_PER_STATEMENT);
        const pairs = part.map((f) => `${sqlText(f.id)}, to_jsonb(${quoteIdent(f.key)})`).join(', ');
        const any = part.map((f) => `${quoteIdent(f.key)} IS NOT NULL`).join(' OR ');
        await c.client.query(
            `INSERT INTO ${target} (point_id, row_id, row_key, vals)
             SELECT $1, id::text, ${rowKey}, jsonb_strip_nulls(jsonb_build_object(${pairs})) FROM ${ref} WHERE ${any}
             ON CONFLICT (point_id, row_id) DO UPDATE SET vals = ${target}.vals || EXCLUDED.vals`,
            [c.pointId],
        );
    }
}

/** The values of one field in the rows `bad` picks (those a type change clears). */
async function copyCleared(c: CopyTarget, field: ModelField, bad: string): Promise<void> {
    const rowKey = c.keyed ? '"_bf_key"::text' : 'NULL';
    await c.client.query(
        `INSERT INTO ${qualified(c.schema, restoreTableName(c.table.id))} (point_id, row_id, row_key, vals)
         SELECT $1, id::text, ${rowKey}, jsonb_build_object(${sqlText(field.id)}, to_jsonb(${quoteIdent(field.key)})) FROM ${qualified(c.schema, c.table.key)} WHERE ${bad}`,
        [c.pointId],
    );
}

async function copyTable(c: CopyTarget): Promise<void> {
    await c.client.query(
        `INSERT INTO ${qualified(c.schema, restoreTableName(c.table.id))} (point_id, row_id, row_key, vals)
         SELECT $1, t.id::text, ${c.keyed ? 't."_bf_key"::text' : 'NULL'}, to_jsonb(t) FROM ${qualified(c.schema, c.table.key)} t`,
        [c.pointId],
    );
}

async function pointRows(client: Queryable, schema: string, tableId: string, pointId: string): Promise<number> {
    const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM ${qualified(schema, restoreTableName(tableId))} WHERE point_id = $1`, [pointId]);
    return Number(rows[0]?.n) || 0;
}

/**
 * `client` runs the migration on the app's schema; `core` (default: `client`) is the core database's
 * client of the same save, for the points' records. They differ when app data has a database of its
 * own (stores/appDataDb.mts).
 */
export type CreateInput = {
    client: Queryable; core?: Queryable | null; appId: string; current: unknown; next: unknown; modelVersion: number; actorId: string | null;
    /** The save clears the values a type change cannot hold (convertTypes with onUnconvertible 'clear'); otherwise none are cleared, none kept. */
    clears?: boolean;
};
export type MadePoint = { id: string; tableId: string; table: string; kind: 'fields' | 'table'; fields: string[]; rows: number; cleared?: boolean };

/** Whether a field named a person in its table (one of its `subjectFields`). */
const isSubject = (table: ModelTable, f: ModelField): boolean => Array.isArray(table.subjectFields) && table.subjectFields.includes(f.key);

/** A field as a point keeps it, marked when it named a person, so erasing a person reaches its kept values. */
const marked = (table: ModelTable, f: ModelField): ModelField => (isSubject(table, f) ? { ...f, [SUBJECT_KEY]: true } : f);

/** The removed fields as a point keeps them: each with the place it had in its table. */
function withPositions(table: ModelTable, fields: ModelField[]): ModelField[] {
    return fields.map((f) => ({ ...marked(table, f), [POSITION_KEY]: table.fields.findIndex((x) => x.id === f.id) }));
}

/**
 * Copies every removal of the save, and every value a type change clears (only a save that clears:
 * `clears`), into its restore point (see the header). Answers the points made.
 */
export async function createRestorePoints(input: CreateInput): Promise<MadePoint[]> {
    const { client, appId } = input;
    const core = input.core || client;
    const schema = appSchemaOf(appId);
    const removals = withoutModelTables(removalsOf(input.current, input.next));
    const made: MadePoint[] = [];
    const days = restorePointDays();
    type Copy = (target: CopyTarget) => Promise<void>;
    type Point = { table: ModelTable, kind: 'fields' | 'table', fields: ModelField[], keyed: boolean, copy: Copy, cleared?: boolean };
    const record = async ({ table, kind, fields, keyed, copy, cleared = false }: Point): Promise<void> => {
        const id = `rp_${randomUUID()}`;
        await client.query(restoreTableDdl(table.id, schema));
        // A table that stays: from now on any delete of its rows takes their kept values along (a removed table is dropped).
        if (kind === 'fields') for (const sql of forgetTriggerDdl(table.id, table.key, schema)) await client.query(sql);
        await copy({ client, schema, pointId: id, table, keyed });
        const rows = await pointRows(client, schema, table.id, id);
        // A type change that clears nothing keeps nothing.
        if (cleared && !rows) return;
        await store().insertPoint(core, {
            id, appId, tableId: table.id, tableKey: table.key, kind, fields, tableDef: kind === 'table' ? table : null,
            rows, modelVersion: input.modelVersion, createdBy: input.actorId, days,
        });
        made.push({ id, tableId: table.id, table: table.key, kind, fields: fields.map((f) => f.key), rows, ...(cleared ? { cleared } : {}) });
    };
    for (const { table, fields } of removals.columns) {
        if (!await tableExists(client, schema, table.key)) continue;
        const present = await columnsOf(client, schema, table.key);
        const kept = fields.filter((f) => present.has(f.key));
        if (!kept.length) continue;
        await record({ table, kind: 'fields', fields: withPositions(table, kept), keyed: isRaw(table) && present.has('_bf_key'), copy: (t) => copyColumns(t, kept) });
    }
    for (const r of input.clears ? retypedOf(input.current, input.next).filter((x) => !isModel(x.table)) : []) {
        if (!await tableExists(client, schema, r.table.key)) continue;
        const present = await columnsOf(client, schema, r.table.key);
        if (!present.has(r.field.key)) continue;
        const kept = { ...marked(r.table, r.field), [CLEARED_KEY]: r.to };
        await record({ table: r.table, kind: 'fields', fields: [kept], keyed: isRaw(r.table) && present.has('_bf_key'), copy: (t) => copyCleared(t, r.field, r.bad), cleared: true });
    }
    for (const table of removals.tables) {
        if (!await tableExists(client, schema, table.key)) continue;
        const present = await columnsOf(client, schema, table.key);
        await record({ table, kind: 'table', fields: table.fields.filter((f) => present.has(f.key)), keyed: isRaw(table) && present.has('_bf_key'), copy: copyTable });
    }
    return made;
}

// ── Putting a removal back ──────────────────────────────────────────────────

/** What a save that puts a removal back carries (`opts.restore` of saveDataModel); `onlyEmpty`: cleared values go back where the cell is still empty. */
export type RestoreRequest = { pointId: string; tableId: string; fieldId?: string; onlyEmpty?: boolean };

function keysIn(next: unknown, req: RestoreRequest): { table: string; field: string | null } | null {
    const t = tablesOf(next).find((x) => x.id === req.tableId);
    if (!t) return null;
    if (!req.fieldId) return { table: t.key, field: null };
    const f = t.fields.find((x) => x.id === req.fieldId);
    return f ? { table: t.key, field: f.key } : null;
}

/**
 * After the plan of a save that puts removals back: their values go back, and the points let go of
 * them. `client` and `core` as in CreateInput.
 */
export async function fillRestored(client: Queryable, appId: string, next: unknown, requests: readonly RestoreRequest[], core: Queryable = client): Promise<number> {
    const schema = appSchemaOf(appId);
    let filled = 0;
    for (const req of requests) {
        const keys = keysIn(next, req);
        if (!keys) continue;
        const target = qualified(schema, keys.table);
        const source = qualified(schema, restoreTableName(req.tableId));
        if (keys.field) {
            const field = quoteIdent(keys.field);
            // Cleared values go back only into a cell nobody filled since.
            const r = await client.query(
                `UPDATE ${target} t SET ${field} = (jsonb_populate_record(NULL::${target}, jsonb_build_object($3::text, r.vals -> $2::text))).${field}
                   FROM ${source} r WHERE r.point_id = $1 AND r.row_id = t.id::text AND r.vals ? $2::text${req.onlyEmpty ? ` AND t.${field} IS NULL` : ''}`,
                [req.pointId, req.fieldId, keys.field],
            ) as { rows: Obj[]; rowCount?: number | null };
            filled += r.rowCount ?? 0;
            await client.query(`UPDATE ${source} SET vals = vals - $2::text WHERE point_id = $1`, [req.pointId, req.fieldId]);
            await client.query(`DELETE FROM ${source} WHERE point_id = $1 AND vals = '{}'::jsonb`, [req.pointId]);
            await store().markFieldRestored(core, appId, req.pointId, String(req.fieldId));
        } else {
            const r = await client.query(
                `INSERT INTO ${target} SELECT (jsonb_populate_record(NULL::${target}, r.vals)).* FROM ${source} r WHERE r.point_id = $1`,
                [req.pointId],
            ) as { rows: Obj[]; rowCount?: number | null };
            filled += r.rowCount ?? 0;
            await client.query(`DELETE FROM ${source} WHERE point_id = $1`, [req.pointId]);
            // The table is back: earlier points of it (removed columns) follow its deletes again.
            for (const sql of forgetTriggerDdl(req.tableId, keys.table, schema)) await client.query(sql);
            await store().markPointRestored(core, appId, req.pointId);
        }
    }
    return filled;
}

// ── Rows that are gone ──────────────────────────────────────────────────────
// A deleted row leaves the restore table of its table in the database itself: the triggers that
// ./restorePointRows.mts forgetTriggerDdl installs when a point is made, whatever path deletes it.

// ── Retention ───────────────────────────────────────────────────────────────

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;
export type PurgeDeps = {
    finished: (limit: number) => Promise<Array<{ id: string; appId: string; ownerId: string; tableId: string }>>;
    inApp: (ownerId: string, appId: string, fn: (run: Run) => Promise<void>) => Promise<void>;
    remove: (appId: string, ids: string[]) => Promise<number>;
    warn: (message: string) => void;
};

function defaultPurgeDeps(): PurgeDeps {
    const db = (): Queryable => store().coreDb();
    return {
        warn: (message) => (nodeRequire('../../telemetry/log') as { warn: (m: string) => void }).warn(message),
        finished: (limit) => store().finishedPoints(db(), limit),
        inApp: (ownerId, appId, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: (o: string, a: string, opts: Obj, f: (run: Run) => Promise<void>) => Promise<void> }).transaction(ownerId, appId, { kind: 'load' }, fn),
        remove: (appId, ids) => store().deletePoints(db(), appId, ids),
    };
}

/** Points past their time, and restored ones, leave the app's schema and the core database. Answers how many. */
export async function purgeRestorePoints(limit = 200, deps: PurgeDeps = defaultPurgeDeps()): Promise<number> {
    const points = await deps.finished(limit);
    const byApp = new Map<string, typeof points>();
    for (const p of points) byApp.set(p.appId, [...(byApp.get(p.appId) ?? []), p]);
    let removed = 0;
    for (const [appId, list] of byApp) {
        // One app whose schema cannot be reached (or whose transaction fails) must not hold up the apps behind it.
        try {
            await deps.inApp(list[0].ownerId, appId, async (run) => {
                for (const tableId of new Set(list.map((p) => p.tableId))) {
                    const name = quoteIdent(restoreTableName(tableId));
                    const present = await run('SELECT to_regclass(?) IS NOT NULL AS present', [name]);
                    if (present.rows[0]?.present !== true) continue;
                    await run(`DELETE FROM ${name} WHERE point_id IN (SELECT jsonb_array_elements_text(?::jsonb))`, [list.filter((p) => p.tableId === tableId).map((p) => p.id)]);
                    const left = await run(`SELECT 1 AS one FROM ${name} LIMIT 1`);
                    if (!left.rows.length) await run(`DROP TABLE IF EXISTS ${name}`);
                }
            });
            removed += await deps.remove(appId, list.map((p) => p.id));
        } catch (e) {
            // Only the kind of failure: the database's words can quote a value.
            deps.warn(`[restore-points] the purge of app ${appId} failed (${String((e as { code?: unknown })?.code || 'error')}); the next pass tries again`);
        }
    }
    return removed;
}
