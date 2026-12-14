/**
 * The quarantine of a model table: the values the load of its raw tables could not store (a wrong
 * amount, a date that is no date), set aside in the shared `_bf_rejects` table instead of making a
 * run fail. The query editor lists them so a person sees which rows did not fit, in which column,
 * with the text that did not, and why.
 *
 * A quarantined row is a copy of source data, so it follows the rules of the copy it lives in
 * (erase.mts, the copy `rejects`): it is erased by its row key and by the keyed hash of the subject
 * values of its row (a person's erase finds it), and it is kept STUDIO_WH_REJECT_DAYS (default 14,
 * 0 = until erased). The load is its only writer.
 *
 * The list is the owner's alone (the routes answer a builder `owner_only` and a stranger 404): the
 * cell text is the source's own value, and may hold a person's data. It is capped at
 * STUDIO_QUERY_QUARANTINE_ROWS rows (default 200; 0: every row); the counts per column and reason
 * cover all of them. Nothing here goes to the AI model.
 */

import { createRequire } from 'node:module';

import { planRecipe } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { assertWarehouse, type ModelApp, type ModelDeps, realModelDeps } from './modelTables.mts';
import { TEXT_LIST, rejectDays } from './erase.mts';
import { personalFieldsOf, tableOf } from './personalKeys.mts';
import { rejectCodeOf, type RejectCode } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);

/** Quarantined rows a list shows at most (STUDIO_QUERY_QUARANTINE_ROWS, default 200; 0: every row). */
export function quarantineRows(): number {
    return envInt('STUDIO_QUERY_QUARANTINE_ROWS', 200, { min: 0 });
}

export type QuarantineRow = {
    table: string;
    rowKey: string;
    field: string;
    /** The text that did not fit, as the source had it (cut at 200 characters when loaded). */
    cell: string | null;
    reason: string;
    /** The reason as a code a screen translates, or null for a reason with no code. */
    code: RejectCode | null;
    /** The step that set it aside, or null for the load itself. */
    stepId: string | null;
    at: string | null;
    /** The kind of person data of the column, or null. */
    personal: string | null;
};
export type QuarantineGroup = { table: string; field: string; reason: string; code: RejectCode | null; count: number };
export type QuarantineList = {
    rows: QuarantineRow[];
    groups: QuarantineGroup[];
    /** Quarantined rows in all (a row with two wrong cells counts twice: one line per cell). */
    total: number;
    truncated: boolean;
    /** Days a quarantined row is kept; 0: until erased. */
    keptDays: number;
};

const EMPTY: QuarantineList = { rows: [], groups: [], total: 0, truncated: false, keptDays: 0 };

/** The raw tables a model table's steps read (the saved steps, or `steps` of one being built). */
function rawTablesOf(model: Obj, saved: Obj | null, steps: unknown[] | undefined): Obj[] {
    if (!saved) return [];
    const table = steps ? { ...saved, recipe: { ...(isObject(saved.recipe) ? saved.recipe : {}), steps } } : saved;
    const inputs = planRecipe(model, { ...table, fields: [{ key: '__probe__', type: 'text' }] }).shape?.inputs ?? [];
    return inputs.map((id) => tableOf(model, id)).filter((x): x is Obj => !!x);
}

/** The model table with that id (404 when there is none), or null without an id. */
function savedTable(model: Obj, tableId: string | undefined): Obj | null {
    if (!tableId) return null;
    const found = tablesOf(model).find((x) => x.id === tableId && x.layer === 'model');
    if (!found) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    return found;
}

const asText =(v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** The quarantine of the raw tables a model table's steps read (the table's saved steps, or `steps` of one being built). */
export async function listQuarantine(app: ModelApp, userId: string, input: { tableId?: string; steps?: unknown[]; limit?: number }, deps: ModelDeps = realModelDeps()): Promise<QuarantineList> {
    if (!userId || userId !== app.userId) throw new HttpError(403, 'owner_only', 'Only the owner of the app reads the rows set aside from its raw data.');
    await assertWarehouse(app, deps);
    const model = await deps.getModel(app);
    if (!model) throw new HttpError(404, 'table_not_found', 'This app has no data model.');
    const saved = savedTable(model, input.tableId);
    const raws = rawTablesOf(model, saved, input.steps);
    const present = raws.length ? (await deps.read(app, `SELECT to_regclass('"_bf_rejects"') IS NOT NULL AS present`, []))[0]?.present : false;
    if (!present) return { ...EMPTY, keptDays: rejectDays() };
    const ids = raws.map((t) => String(t.id));
    const cap = input.limit ?? quarantineRows();
    const groups = await deps.read(app, `SELECT table_id, field, reason, COUNT(*) AS n FROM "_bf_rejects" WHERE table_id IN ${TEXT_LIST} GROUP BY table_id, field, reason ORDER BY n DESC, table_id, field`, [JSON.stringify(ids)]);
    const rows = await deps.read(
        app,
        `SELECT table_id, row_key, field, cell_text, reason, step_id, created_at FROM "_bf_rejects" WHERE table_id IN ${TEXT_LIST} ORDER BY created_at DESC, row_key, field${cap > 0 ? ` LIMIT ${Math.trunc(cap) + 1}` : ''}`,
        [JSON.stringify(ids)],
    );
    const nameOf = new Map(raws.map((t) => [String(t.id), String(t.name ?? t.key)]));
    const personalOf = new Map(raws.map((t) => [String(t.id), personalFieldsOf(model, t)]));
    const named = (id: unknown): string => nameOf.get(String(id)) ?? String(id);
    return {
        rows: (cap > 0 ? rows.slice(0, cap) : rows).map((r) => ({
            table: named(r.table_id), rowKey: String(r.row_key), field: String(r.field), cell: asText(r.cell_text), reason: String(r.reason), code: rejectCodeOf(String(r.reason)),
            stepId: asText(r.step_id), at: r.created_at ? new Date(r.created_at as string).toISOString() : null, personal: personalOf.get(String(r.table_id))?.[String(r.field)] ?? null,
        })),
        groups: groups.map((g) => ({ table: named(g.table_id), field: String(g.field), reason: String(g.reason), code: rejectCodeOf(String(g.reason)), count: Number(g.n) })),
        total: groups.reduce((n, g) => n + Number(g.n), 0),
        truncated: cap > 0 && rows.length > cap,
        keptDays: rejectDays(),
    };
}
