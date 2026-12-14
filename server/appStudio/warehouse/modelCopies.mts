/**
 * The copies a model table makes of loaded rows, and how a person's rows are erased from them. The
 * erase register (erase.mts) names them; this module holds what they do, so it imports nothing of
 * the register.
 *
 *   model        the model table itself, in the app's schema under its key
 *   model_next   the table a refresh fills before the swap (`_bf_next_<tableId>`), and the name the
 *                live table has for the moment of the swap (`_bf_old_<tableId>`, dropped in the same
 *                transaction, so it is never seen after a commit)
 *   model_parts  the map of a model table refreshed in parts (refreshParts.mts): per source row its id
 *                and the keyed digest of the key it belongs to (`_bf_parts_<tableId>`, and
 *                `_bf_parts_next_<tableId>` beside the next table). No value of a row; an erase takes
 *                the erased keys' row ids out of it
 *
 * A model table whose rows are rows of one raw table (every step keeps rows: from, filter, derive,
 * dedupe, a join of one row onto each) keeps the raw row's id, so erasing a key deletes exactly
 * that row: its id is the raw row's (rawRows.mts rowIdOf). Any other model table that reads the
 * raw table is emptied until its next refresh, which rebuilds it without the erased rows; the erase
 * queues that refresh at once (refreshRun.mts queueAfterErase). A window step (a previous value, a
 * running total, a rank) reads the rows around each row, so a table with one is emptied too: a
 * neighbour's row would keep the erased person's value until its refresh.
 *
 * A PICTURE IN TIME keeps past periods its refresh cannot make again. When the rows under its picture
 * step keep the raw row's id, each row's `picture_of` holds that id, so the erase deletes only the
 * person's rows of every period (by `picture_of`, and by the carried subject columns) and the other
 * people's past periods stay. Any other picture is emptied, and its past periods are lost: the
 * preview and the receipt say so (`pastLost`). Erasing a person by value
 * (`eraseSubjectFromModels`) also takes every row whose columns carry a subject field of the raw
 * table (by lineage) and hold the value, and empties the same others. A refresh that was filling
 * while the erase ran sees the erase mark of the raw table go up and fills again instead of swapping
 * (erase.mts markErase, refreshRun.mts), and drops, just before its swap, every row whose raw row is
 * gone, so no copy keeps a row of an erased key.
 */

import { isModelTable, nextTableName, oldTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { PICTURE_OF, PICTURE_PERIOD, pictureOf } from '../../core/dataEngine/recipeSteps/picture.mts';
import { rowIdOf } from './rawRows.mts';

type Obj = Record<string, unknown>;
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const TEXT_LIST = '(SELECT jsonb_array_elements_text(?::jsonb))';

/** The model tables of a model. */
export function modelTablesOf(model: unknown): Obj[] {
    return tablesOf(model).filter((t) => isModelTable(t) && typeof t.id === 'string' && typeof t.key === 'string');
}

/** The keys of the model tables (the copy `model` in the app's schema). */
export function modelTableKeys(model: unknown): Set<string> {
    return new Set(modelTablesOf(model).map((t) => String(t.key)));
}

/** True for a refresh's own table of a model table (`model_next`). */
export function isNextTableName(name: string): boolean {
    return /^_bf_(next|old)_tbl_[a-z0-9_]{1,40}$/.test(name);
}

/**
 * A model table that reads a raw table, and how its rows are found again: `idColumn` holds the raw
 * row's id (`id` when every row is a row of the raw table, `picture_of` for a picture in time of such
 * rows), or is null when its rows are no rows of the raw table (the erase empties it). `pastLost`: a
 * picture in time that is emptied, whose past periods no refresh brings back.
 */
export type Reader = { table: Obj; keepsIds: boolean; idColumn: string | null; pastLost: boolean };

/** Whether the rows under the picture step of a picture in time keep the raw row's id (the header). */
function picturedIds(model: unknown, t: Obj): boolean {
    const steps = isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : [];
    if (!pictureOf(t) || steps.length < 2) return false;
    const fields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).filter((f) => f.key !== PICTURE_PERIOD && f.key !== PICTURE_OF);
    return recipeRoots(model, { ...t, recipe: { ...(t.recipe as Obj), steps: steps.slice(0, -1) }, fields }).keepsIds;
}

/**
 * The model tables that read raw table `rawId`, also through other model tables (a model table on a
 * model table), with how their rows are found again (Reader).
 */
export function readersOf(model: unknown, rawId: string): Reader[] {
    const out: Reader[] = [];
    for (const t of modelTablesOf(model)) {
        const roots = recipeRoots(model, t);
        if (!roots.inputs.includes(rawId)) continue;
        const idColumn = roots.keepsIds ? 'id' : picturedIds(model, t) ? PICTURE_OF : null;
        out.push({ table: t, keepsIds: roots.keepsIds, idColumn, pastLost: !idColumn && !!pictureOf(t) });
    }
    return out;
}

/** The model tables whose recipe reads table `tableId` itself (one step down the chain). */
export function directReadersOf(model: unknown, tableId: string): Obj[] {
    return modelTablesOf(model).filter((t) => (planRecipe(model, t).shape?.inputs ?? []).includes(tableId));
}

async function tableExists(run: Run, name: string): Promise<boolean> {
    const { rows } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(name)]);
    return rows[0]?.present === true;
}

/** Delete the rows of `keys` (of raw table `rawId`) from `name` by the column that holds the raw row's id, or every row without one. */
async function eraseIn(run: Run, name: string, rawId: string, keys: readonly string[], idColumn: string | null): Promise<number> {
    if (!idColumn) return (await run(`DELETE FROM ${qi(name)}`)).changes;
    const ids = keys.map((k) => rowIdOf(rawId, k));
    return (await run(`DELETE FROM ${qi(name)} WHERE ${qi(idColumn)} IN ${TEXT_LIST}`, [ids])).changes;
}

/** Erase keys of raw table `rawId` from every model table that reads it. */
export async function eraseFromModels(run: Run, { tableId, keys, model }: { tableId: string; keys: readonly string[]; model?: unknown }): Promise<number> {
    let n = 0;
    for (const { table, idColumn } of readersOf(model, tableId)) {
        if (await tableExists(run, String(table.key))) n += await eraseIn(run, String(table.key), tableId, keys, idColumn);
    }
    return n;
}

/**
 * Erase a person by their value (`value`, found in the raw table's subject `fields`) from every model
 * table that reads raw table `tableId` (`which`: the live tables, or the ones a refresh is filling).
 * A row whose rows are rows of the raw table goes when a column that carries a subject field (by its
 * lineage, through every step) holds the value; any other model table is emptied until its next
 * refresh. `match` is how a value is compared (erase.mts subjectMatch).
 */
export async function eraseSubjectFromModels(
    run: Run, ctx: { tableId: string; value: string; fields: readonly string[]; model?: unknown },
    match: (column: string, value: string) => string, which: 'live' | 'next',
): Promise<number> {
    let n = 0;
    for (const { table, idColumn } of readersOf(ctx.model, ctx.tableId)) {
        const names = which === 'live' ? [String(table.key)] : [nextTableName(String(table.id)), oldTableName(String(table.id))];
        const carried = carriedSubjectColumns(ctx.model, table, ctx.tableId, ctx.fields);
        for (const name of names) {
            if (!(await tableExists(run, name))) continue;
            if (!idColumn) { n += (await run(`DELETE FROM ${qi(name)}`)).changes; continue; }
            if (!carried.length) continue;
            const where = carried.map((c) => match(`${qi(c)}::text`, ctx.value)).join(' OR ');
            n += (await run(`DELETE FROM ${qi(name)} WHERE ${where}`, carried.map(() => ctx.value))).changes;
        }
    }
    return n;
}

/** True for the map of a model table refreshed in parts (`model_parts`), the next one too. */
export function isPartsTableName(name: string): boolean {
    return /^_bf_parts_(next_)?tbl_[a-z0-9_]{1,40}$/.test(name);
}

/** Erase keys of raw table `rawId` from the maps of every model table refreshed in parts: the rows of their ids go. */
export async function eraseFromParts(run: Run, { tableId, keys, model }: { tableId: string; keys: readonly string[]; model?: unknown }): Promise<number> {
    const ids = keys.map((k) => rowIdOf(tableId, k));
    let n = 0;
    for (const { table } of readersOf(model, tableId)) {
        for (const name of [`_bf_parts_${String(table.id)}`, `_bf_parts_next_${String(table.id)}`]) {
            if (await tableExists(run, name)) n += (await run(`DELETE FROM ${qi(name)} WHERE "src" IN ${TEXT_LIST}`, [ids])).changes;
        }
    }
    return n;
}

/** The columns of model table `table` that carry a subject field of raw table `rawId` (by lineage, through every step). */
export function carriedSubjectColumns(model: unknown, table: unknown, rawId: string, fields: readonly string[]): string[] {
    return [...recipeRoots(model, table).reads]
        .filter(([, reads]) => reads.some((r) => r.table === rawId && fields.includes(r.field))).map(([key]) => key);
}

/**
 * What erasing a person would do to one model table: its rows of the person go, or it is emptied and
 * filled again; `lost`: an emptied picture in time, whose past periods are not filled again.
 */
export type ModelErasePreview = { tableId: string; name: string; rows: number; emptied: boolean; lost: boolean };

/**
 * What erasing a person (`keys` of raw table `tableId`, and `value` in its subject `fields`) would take
 * from the live model tables that read it, counted with the matching of the erase itself (`eraseIn`
 * by the raw rows' ids, `eraseSubjectFromModels` by the carried columns); a table whose rows are no
 * rows of the raw table counts every row, as the erase empties it. Reads only.
 */
export async function previewModelErase(
    run: Run, ctx: { tableId: string; keys: readonly string[]; value: string; fields: readonly string[]; model?: unknown },
    match: (column: string, value: string) => string,
): Promise<ModelErasePreview[]> {
    const out: ModelErasePreview[] = [];
    for (const { table, idColumn, pastLost } of readersOf(ctx.model, ctx.tableId)) {
        const name = String(table.key);
        const label = typeof table.name === 'string' && table.name ? table.name : name;
        if (!(await tableExists(run, name))) continue;
        if (!idColumn) {
            const { rows } = await run(`SELECT COUNT(*) AS n FROM ${qi(name)}`);
            out.push({ tableId: String(table.id), name: label, rows: Number(rows[0]?.n ?? 0), emptied: true, lost: pastLost });
            continue;
        }
        const carried = carriedSubjectColumns(ctx.model, table, ctx.tableId, ctx.fields);
        const ors = [`${qi(idColumn)} IN ${TEXT_LIST}`, ...carried.map((c) => match(`${qi(c)}::text`, ctx.value))];
        const params = [ctx.keys.map((k) => rowIdOf(ctx.tableId, k)), ...carried.map(() => ctx.value)];
        const { rows } = await run(`SELECT COUNT(*) AS n FROM ${qi(name)} WHERE ${ors.join(' OR ')}`, params);
        out.push({ tableId: String(table.id), name: label, rows: Number(rows[0]?.n ?? 0), emptied: false, lost: false });
    }
    return out;
}

/** Erase keys of raw table `rawId` from the table a refresh of each model table that reads it is filling. */
export async function eraseFromNext(run: Run, { tableId, keys, model }: { tableId: string; keys: readonly string[]; model?: unknown }): Promise<number> {
    let n = 0;
    for (const { table, idColumn } of readersOf(model, tableId)) {
        for (const name of [nextTableName(String(table.id)), oldTableName(String(table.id))]) {
            if (await tableExists(run, name)) n += await eraseIn(run, name, tableId, keys, idColumn);
        }
    }
    return n;
}
