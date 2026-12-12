/**
 * Erasing a person from a table that was removed from the data model.
 *
 * An app table: its rows sit in the table's restore point until the point expires. The person
 * names the fields that identify someone (`fields`, keys of the kept table) and the value
 * (`subject`); every kept row whose value in one of those fields is that value, by the rule of a
 * live table (warehouse/erase.mts subjectMatch), leaves the point. Audited as below.
 *
 * A raw table: the table itself is gone,
 * so the warehouse erase (warehouse/warehouseService.mts eraseFromTable, model tables only) cannot find it, but its
 * rows still sit in the table's restore point (`_bf_removed_<tableId>`, ./restorePoints.mts) until
 * the point expires. Here a key, or every key whose subject fields held a value, leaves every
 * registered copy in the app's schema (warehouse/erase.mts: the restore point, the rejects, the seen
 * keys) and its hash goes into `_bf_suppressed`, so neither a restore nor a later load brings the
 * person back. The erase is audited as the warehouse erase is (`studio_wh_erase`).
 *
 * The subject is looked up in the rows of the table's restore point, which keep the whole row by
 * column key, so the table's `subjectFields` (field keys, kept in the point's table definition) find
 * it there. A table that is still in the model is refused: the warehouse erase is the way for it.
 */

import { createRequire } from 'node:module';
import { registeredCopies, subjectMatch } from '../warehouse/erase.mts';
import type { TxRun } from '../warehouse/erase.mts';
import { ensureHiddenTables } from '../warehouse/hiddenTables.mts';
import { suppressHash } from '../warehouse/rawRows.mts';
import { restoreTableName } from './restorePointRows.mts';
import { quoteIdent } from './rowGuard.mts';
import type { RestorePoint } from '../../stores/studioAppData/restorePointStore.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
export type RemovedEraseInput = { keys?: readonly string[]; subject?: string; fields?: readonly string[] };
export type RemovedEraseResult = { keys: number; rows: number; rejects: number };

export type RemovedEraseDeps = {
    getModel: (app: App) => Promise<unknown>;
    point: (appId: string, tableId: string) => Promise<RestorePoint | null>;
    transaction: <T>(app: App, fn: (run: TxRun) => Promise<T>) => Promise<T>;
    audit: (event: 'studio_wh_erase', target: { type: 'studio_app'; id: string; orgId: string | null }, userId: string, details: Obj) => Promise<void>;
};

function defaultDeps(): RemovedEraseDeps {
    const points = () => nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts');
    return {
        getModel: async (app) => (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: unknown } | null> }).getDataModel(app.id, app.userId))?.model ?? null,
        point: (appId, tableId) => points().pointOfTable(points().coreDb(), appId, tableId),
        transaction: (app, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: Obj, f: (run: TxRun) => Promise<T>) => Promise<T> }).transaction(app.userId, app.id, { kind: 'load' }, fn),
        audit: async (event, target, userId, details) => {
            const { auditWarehouse } = nodeRequire('../warehouse/audit.mts') as typeof import('../warehouse/audit.mts');
            await auditWarehouse(event, target, userId, details);
        },
    };
}

const tablesOf = (model: unknown): Obj[] => (model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as { tables: Obj[] }).tables : []);
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []);

/** The source keys of the rows in the table's restore point whose subject fields hold `value`, by the rule of a live table (erase.mts subjectMatch). */
async function subjectKeysInPoint(run: TxRun, point: RestorePoint, fields: readonly string[], value: string): Promise<string[]> {
    const where = fields.map(() => subjectMatch('(vals->>?)', value)).join(' OR ');
    const { rows } = await run(
        `SELECT DISTINCT row_key AS k FROM ${quoteIdent(restoreTableName(point.tableId))} WHERE point_id = ? AND row_key IS NOT NULL AND (${where}) LIMIT 100000`,
        [point.id, ...fields.flatMap((f) => [f, value])],
    );
    return rows.map((r) => String(r.k));
}

/** The removed table's open restore point, or the refusal. */
async function removedPoint(app: App, tableId: string, deps: RemovedEraseDeps): Promise<RestorePoint> {
    if (tablesOf(await deps.getModel(app)).some((t) => t.id === tableId)) {
        throw new HttpError(409, 'table_not_removed', 'This table is still in the data model: erase from it in the warehouse panel.');
    }
    const point = await deps.point(app.id, tableId);
    if (!point) throw new HttpError(404, 'removed_table_not_found', 'This app has no removed table with that id whose rows are still kept.');
    return point;
}

/** The field keys of a removed app table that the person named, each one a field of the kept table; or the refusal. */
function namedFields(point: RestorePoint, input: RemovedEraseInput): string[] {
    const kept = new Set((Array.isArray(point.tableDef?.fields) ? point.tableDef.fields as Obj[] : []).map((f) => f.key).filter((k): k is string => typeof k === 'string'));
    const fields = [...new Set(textList(input.fields))];
    if (input.keys !== undefined || input.subject === undefined || !fields.length) {
        throw new HttpError(400, 'subject_and_fields', 'Name the person (subject) and the fields that identify them (fields): a removed app table keeps no source keys.');
    }
    const unknown = fields.filter((f) => !kept.has(f));
    if (unknown.length) throw new HttpError(400, 'unknown_fields', 'Name only fields of the removed table.');
    return fields;
}

/** A person from the rows a removed app table's restore point keeps (see the top). */
/** The ids a point of the table keeps a field's value under: its key in a removed table's rows, its id in a removed column's. */
function fieldNames(point: RestorePoint, keys: readonly string[]): string[] {
    const defs = Array.isArray(point.tableDef?.fields) ? point.tableDef.fields as Obj[] : [];
    return keys.flatMap((k) => [k, ...defs.filter((f) => f.key === k && typeof f.id === 'string').map((f) => String(f.id))]);
}

/**
 * The rows of the person in EVERY point of the table: found by the named fields (in the table's
 * own point, by key, and in a point of a column removed earlier, by the field's id), then each of
 * those rows leaves every point of the table, so a column removed before the table went keeps no
 * value of theirs either.
 */
async function eraseFromRemovedAppTable(app: App, point: RestorePoint, input: RemovedEraseInput, userId: string, deps: RemovedEraseDeps): Promise<RemovedEraseResult> {
    const names = fieldNames(point, namedFields(point, input));
    const value = String(input.subject);
    const where = names.map(() => subjectMatch('(vals->>?)', value)).join(' OR ');
    const restore = quoteIdent(restoreTableName(point.tableId));
    const rows = await deps.transaction(app, async (run) => (await run(
        `DELETE FROM ${restore} WHERE row_id IN (SELECT row_id FROM ${restore} WHERE ${where})`,
        names.flatMap((f) => [f, value]),
    )).changes ?? 0);
    await deps.audit('studio_wh_erase', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId: point.tableId, keyCount: 0, rows, rejects: 0 });
    return { keys: 0, rows: Number(rows) || 0, rejects: 0 };
}

/** Erase keys, or a person, from everything a removed table left behind. Postgres only (restore points are). */
export async function eraseFromRemovedTable(app: App, tableId: string, input: RemovedEraseInput, userId: string, deps: RemovedEraseDeps = defaultDeps()): Promise<RemovedEraseResult> {
    const point = await removedPoint(app, tableId, deps);
    if (point.tableDef?.layer !== 'raw') return eraseFromRemovedAppTable(app, point, input, userId, deps);
    const subjectFields = textList(point.tableDef?.subjectFields);
    if (input.subject !== undefined && !subjectFields.length) {
        throw new HttpError(400, 'no_subject_fields', 'This table named no subject fields, so a person cannot be found in it. Erase by key.');
    }
    const out = await deps.transaction(app, async (run) => {
        await ensureHiddenTables(run);
        const found = input.keys ? [...input.keys] : await subjectKeysInPoint(run, point, subjectFields, String(input.subject));
        const keys = [...new Set(found.filter((k) => typeof k === 'string' && k))];
        if (!keys.length) return { keys: 0, rows: 0, rejects: 0 };
        let rows = 0; let rejects = 0;
        // Every copy but the raw table itself, which is gone (a table under the same key now is another table).
        for (const copy of registeredCopies()) {
            if (copy.where !== 'app_schema' || !copy.eraseKeys || copy.name === 'raw') continue;
            const n = await copy.eraseKeys(run, { tableId, tableKey: point.tableKey, keys });
            if (copy.name === 'rejects') rejects += n; else if (copy.name === 'restore_points') rows += n;
        }
        await run(
            'INSERT INTO "_bf_suppressed" (table_id, key_hash) SELECT ?, h FROM jsonb_array_elements_text(?::jsonb) AS h ON CONFLICT DO NOTHING',
            [tableId, keys.map((k) => suppressHash(tableId, k))],
        );
        return { keys: keys.length, rows, rejects };
    });
    await deps.audit('studio_wh_erase', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, keyCount: out.keys, rows: out.rows, rejects: out.rejects });
    return out;
}
