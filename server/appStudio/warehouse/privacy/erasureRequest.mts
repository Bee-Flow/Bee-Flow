/**
 * An erasure request: one person, found by a value that identifies them (an e-mail address, a
 * customer number), erased from every table of loaded data of an app at once. The owner's alone.
 *
 *   preview  per raw table, how many of its rows the person's value reaches (every column the register
 *            shows as personal: its subject fields and the columns recognised by their name, unless decided
 *            "not personal" (personalKeys.mts searchFieldsOf), and
 *            the kept rows of a removed subject column), and per model table that reads it what the
 *            erase would take: the rows of the person, or every row when its rows are no rows of the
 *            raw table (a group, a union, a join, a window) and the erase empties it until its refresh
 *            fills it again; for an emptied picture in time, that its past periods are lost (`lost`).
 *            Counted with the matching of the erase itself (erase.mts subjectKeysOf and subjectMatch,
 *            modelCopies.mts previewModelErase), never a second reading of it.
 *   erase    the existing erase of a person (warehouseService.mts eraseFromTable) on every raw table
 *            that names subject fields: every registered copy (raw rows, values set aside, restore
 *            points, model tables and the tables a refresh is filling, the measure cache, test data),
 *            the person's keys and keyed value hash suppressed for later loads, and the model tables
 *            that read it queued for a refresh. Each table writes its own `studio_wh_erase`; the
 *            request writes `studio_wh_erasure_request` with a receipt id and the counts.
 *
 * The value looked for is never stored, logged or written to the audit list, and the receipt
 * holds counts and names of tables only. What the app does not reach is said in the answer
 * (`outside`): the app's own tables (rows people entered), the systems the data came from, and
 * files and messages outside the warehouse.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

import { isModelTable, isRawTable, loadSources } from '../../../core/dataEngine/dataModel/warehouseWords.mts';
import { subjectKeysOf, subjectMatch, type SubjectPoint } from '../erase.mts';
import { previewModelErase, readersOf, type ModelErasePreview } from '../modelCopies.mts';
import { eraseFromTable, realServiceDeps, type ServiceDeps, type WhApp } from '../warehouseService.mts';
import { personalFieldsOf, searchFieldsOf } from '../personalKeys.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);
const nameOf = (t: Obj): string => str(t.name) || str(t.key);

export type ErasureDeps = Pick<ServiceDeps, 'getModel' | 'transaction' | 'audit' | 'subjectPoints'> & Partial<ServiceDeps>;

/** A raw table the person can be looked for in: its subject fields, or the marked fields of its restore points. */
type Searchable = { table: Obj; fields: string[]; points: SubjectPoint[] };

/** What a person's erase reaches of one raw table, and of the model tables that read it. */
export type TablePreview = { tableId: string; name: string; rows: number; columns: string[]; models: ModelErasePreview[] };

/** What the app does not reach from here, by kind (the screen puts each in words). */
export type Outside = { appTables: Array<{ tableId: string; name: string }>; sources: Array<{ sourceId: string; name: string }>; unsearchable: Array<{ tableId: string; name: string }> };

export type ErasurePreview = { tables: TablePreview[]; rows: number; outside: Outside };

export type ErasureReceipt = {
    receiptId: string; at: string;
    tables: Array<{ tableId: string; name: string; rows: number; rejects: number; columns: string[] }>;
    /** `refilled` false: an emptied picture in time, whose past periods no refresh brings back. */
    models: Array<{ tableId: string; name: string; refilled: boolean }>;
    rows: number; rejects: number; outside: Outside;
};

/** The names of the columns searched, as the screen shows them. */
function columnNames(table: Obj, fields: string[]): string[] {
    const all = Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    return fields.map((k) => str(all.find((x) => x.key === k)?.name) || k);
}

function cleanValue(value: unknown): string {
    const v = typeof value === 'string' ? value.trim() : '';
    if (!v) throw new HttpError(400, 'subject_required', 'Give the value that identifies the person: an e-mail address or a customer number.');
    return v;
}

/** The raw tables a person can be looked for in, and the ones that name no column to look in. */
async function searchable(app: WhApp, model: Obj, deps: ErasureDeps): Promise<{ found: Searchable[]; unsearchable: Obj[] }> {
    const found: Searchable[] = [];
    const unsearchable: Obj[] = [];
    for (const t of tablesOf(model).filter(isRawTable)) {
        const points = deps.subjectPoints ? await deps.subjectPoints(app, str(t.id)) : [];
        const fields = searchFieldsOf(t);
        if (fields.length || points.some((p) => p.fieldIds.length)) found.push({ table: t, fields, points });
        else unsearchable.push(t);
    }
    return { found, unsearchable };
}

/** What stays outside: the app's own tables that hold personal data, the sources, the raw tables without a column to look in. */
function outsideOf(model: Obj, unsearchable: Obj[]): Outside {
    const ref = (t: Obj) => ({ tableId: str(t.id), name: nameOf(t) });
    const appTables = tablesOf(model).filter((t) => !isRawTable(t) && !isModelTable(t) && Object.keys(personalFieldsOf(model, t)).length > 0);
    const sources = loadSources(model).map((c) => ({ sourceId: str(c.id), name: str(c.name) || str(c.id) }));
    return { appTables: appTables.map(ref), sources, unsearchable: unsearchable.map(ref) };
}

async function modelOf(app: WhApp, deps: ErasureDeps): Promise<Obj> {
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'no_data_model', 'This app has no data yet.');
    return model;
}

/** Where the person would be erased, counted; nothing is changed. Audited with the counts, never the value. */
export async function previewErasure(app: WhApp, subject: unknown, userId: string, deps: ErasureDeps = realServiceDeps()): Promise<ErasurePreview> {
    const value = cleanValue(subject);
    const model = await modelOf(app, deps);
    const { found, unsearchable } = await searchable(app, model, deps);
    const tables = await deps.transaction(app, async (run) => {
        const out: TablePreview[] = [];
        for (const s of found) {
            const ref = { id: str(s.table.id), key: str(s.table.key), subjectFields: s.fields };
            const keys = await subjectKeysOf(run, ref, value, s.points);
            const models = await previewModelErase(run, { tableId: ref.id, keys, value, fields: s.fields, model }, subjectMatch);
            out.push({ tableId: ref.id, name: nameOf(s.table), rows: keys.length, columns: columnNames(s.table, s.fields), models });
        }
        return out;
    });
    const rows = tables.reduce((n, t) => n + t.rows, 0);
    await deps.audit('studio_wh_erasure_preview', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tables: tables.filter((t) => t.rows > 0).length, rows });
    return { tables, rows, outside: outsideOf(model, unsearchable) };
}

/**
 * Erase the person from every raw table that names subject fields, through the existing erase of a
 * person (one transaction per table, each audited); answers the receipt the owner keeps.
 */
export async function eraseErasure(app: WhApp, subject: unknown, userId: string, deps: ErasureDeps = realServiceDeps()): Promise<ErasureReceipt> {
    const value = cleanValue(subject);
    const model = await modelOf(app, deps);
    const { found, unsearchable } = await searchable(app, model, deps);
    const tables: ErasureReceipt['tables'] = [];
    const touched = new Map<string, { tableId: string; name: string; refilled: boolean }>();
    for (const s of found) {
        const erased = await eraseFromTable(app, str(s.table.id), { subject: value }, userId, deps as ServiceDeps);
        tables.push({ tableId: str(s.table.id), name: nameOf(s.table), rows: erased.rows, rejects: erased.rejects, columns: columnNames(s.table, s.fields) });
        if (erased.rows > 0 || erased.keys > 0) {
            for (const r of readersOf(model, str(s.table.id))) touched.set(str(r.table.id), { tableId: str(r.table.id), name: nameOf(r.table), refilled: !r.pastLost });
        }
    }
    const rows = tables.reduce((n, t) => n + t.rows, 0);
    const rejects = tables.reduce((n, t) => n + t.rejects, 0);
    const receiptId = randomUUID();
    await deps.audit('studio_wh_erasure_request', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, {
        receiptId, tables: tables.length, rows, rejects, models: touched.size,
    });
    return { receiptId, at: new Date().toISOString(), tables, models: [...touched.values()], rows, rejects, outside: outsideOf(model, unsearchable) };
}
