/**
 * History of a table of things: "keep history" on a column of a model table whose recipe makes one
 * row per thing (an `entity` step). The table itself keeps one row per thing with its values of now;
 * a companion table `_bf_hist_<tableId>` keeps a row per period in which the values held:
 *
 *   history: { columns: ["region", …], changedOn?: "<column>" }      on the model table (validated by
 *                                                                      dataModel/modelTimeValidate.mts)
 *
 *   id                the thing's own stable id (the entity step's keyed digest: it survives every refresh)
 *   the fields        the thing's values in that period (every field of the table)
 *   _bf_valid_from    when the period began; empty for the first period of a thing: it holds from
 *                     the start of what is known
 *   _bf_valid_to      when it ended; empty for the current row
 *   _bf_current       true for the one current row of a thing (a unique index over the current rows)
 *   _bf_recorded_at   when the row was written
 *
 * WRITTEN BY THE REFRESH, never by the recipe: `keepHistory(run, model, tableId, state)` runs in the
 * transaction that changes the live rows (refreshRun.mts): after the swap of a whole refresh, after the
 * merge of a refresh in parts, after a period rebuild, after held rows were let through. `state` is
 * the table that holds the values of now (the live table at that moment). In order:
 *
 *   1. a thing that is gone: its current row ends now
 *   2. a thing whose tracked columns changed: its current row ends; when the table also carries the
 *      `changedOn` column and it holds a date after the start of that row, at that date, else now
 *   3. a thing with no current row (new, changed, or back): a current row, starting where its last
 *      row ended (empty for a thing never seen)
 *   4. a change of a column without history is written into the current row (no new period)
 *
 * WHEN HISTORY STARTS. History cannot be invented: without `changedOn` it starts at the refresh after
 * it is switched on, every thing with one row that holds from the start. With `changedOn`, a column
 * of the rows the things are made from (the step before the entity step) that says when a row's
 * values began, the first refresh BACKFILLS it: per thing, the rows in that order, a new period where
 * a tracked value differs from the row before. Then 1 to 4 run as always.
 *
 * Switching history off removes the history table, and so does removing the model table (the data
 * model's migration drops `_bf_hist_<tableId>`, dataModel/migrationHistory.mts). An erase reaches it
 * (erase.mts registers it): by key, the history of every model table that reads the raw table is
 * emptied (its rows carry no source key) and starts again; by value, the rows whose columns carry the
 * value go. Both reach a history table that exists whatever the table's setting says now. A history
 * table of no model table of the app fails the erase register's phase gate. LAYER: appStudio/warehouse.
 */

import { createRequire } from 'node:module';

import { historyTableName, isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipePrefix, planRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { entityKeySql, isTextKey } from '../../core/dataEngine/recipeSteps/entity.mts';
import { rowIdKeyOf } from './rawRows.mts';

const nodeRequire = createRequire(import.meta.url);
const { pgType } = nodeRequire('../../core/dataEngine/dataModel/ddl') as { pgType: (f: unknown) => string };

type Obj = Record<string, unknown>;
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);
const OWNER_ACCESS = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });

export type HistoryConfig = { columns: string[]; changedOn?: string };
export const HISTORY_PREFIX = '_bf_hist_';
export { historyTableName };
export const isHistoryTableName = (name: string): boolean => name.startsWith(HISTORY_PREFIX);
const SYSTEM = ['id', 'created_at', 'updated_at', 'created_by', 'org_id'];

/** The history setting of a model table, or null when it keeps none. */
export function historyOf(t: unknown): HistoryConfig | null {
    if (!isObject(t) || !isObject(t.history) || !Array.isArray(t.history.columns) || !t.history.columns.length) return null;
    const columns = t.history.columns.filter((c): c is string => typeof c === 'string');
    return { columns, ...(typeof t.history.changedOn === 'string' && t.history.changedOn ? { changedOn: t.history.changedOn } : {}) };
}

/** What the model tables' view says of time and pairs: the columns with history and the change date (null without), and whether it is a table in between. */
export type TimeView = { history: { columns: string[]; changedOn: string | null } | null; bridge: boolean };
export function timeViewOf(t: Obj): TimeView {
    const h = historyOf(t);
    return { history: h ? { columns: h.columns, changedOn: h.changedOn ?? null } : null, bridge: t.bridge === true };
}

/** The index of the entity step of a recipe, or -1. */
export function entityStepIndex(t: unknown): number {
    const steps = isObject(t) && isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : [];
    return steps.findIndex((s) => isObject(s) && Object.keys(s).length === 1 && isObject(s.entity));
}

function entityBodyOf(t: Obj): { key: string[] } {
    const steps = (t.recipe as Obj).steps as Obj[];
    return steps[entityStepIndex(t)].entity as { key: string[] };
}

/** The stored fields of a model table with their column types. */
function fieldsOf(t: Obj): Array<{ key: string; type: string }> {
    return (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => ({ key: String(f.key), type: pgType(f) }));
}

async function ensureTable(run: Run, t: Obj): Promise<string> {
    const id = String(t.id);
    const name = qi(historyTableName(id));
    const fields = fieldsOf(t);
    await run(`CREATE TABLE IF NOT EXISTS ${name} ("id" TEXT NOT NULL, "created_at" TIMESTAMPTZ, "updated_at" TIMESTAMPTZ, "created_by" TEXT, "org_id" TEXT, `
        + '"_bf_valid_from" TIMESTAMPTZ, "_bf_valid_to" TIMESTAMPTZ, "_bf_current" BOOLEAN NOT NULL, "_bf_recorded_at" TIMESTAMPTZ NOT NULL DEFAULT NOW())');
    // A field added to the table later gets its column here too.
    for (const f of fields) await run(`ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS ${qi(f.key)} ${f.type}`);
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS ${qi(`_bf_hcur_${id}`)} ON ${name} ("id") WHERE "_bf_current"`);
    await run(`CREATE INDEX IF NOT EXISTS ${qi(`_bf_hvf_${id}`)} ON ${name} ("id", "_bf_valid_from")`);
    return name;
}

const differ = (cols: readonly string[], a: string, b: string): string => (cols.length ? cols.map((c) => `${a}.${qi(c)} IS DISTINCT FROM ${b}.${qi(c)}`).join(' OR ') : 'FALSE');

/**
 * The first history of a table whose rows carry when their values began (the header): per thing,
 * a period wherever a tracked value differs from the row before, in the order of `changedOn`.
 */
async function backfill(run: Run, model: unknown, t: Obj, cfg: Required<HistoryConfig>, into: { hist: string; state: string }): Promise<number> {
    const { hist, state } = into;
    const at = entityStepIndex(t);
    const key = entityBodyOf(t).key;
    const prefix = compileRecipePrefix(model, t, at, [...key, ...cfg.columns, cfg.changedOn], { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t) });
    const keys = key.map(qi);
    const tracked = cfg.columns.map(qi);
    const keyRead = key.map((k) => `${entityKeySql(k, isTextKey(prefix.shape, k))} AS ${qi(k)}`);
    const values = `CAST(json_build_array(${tracked.join(', ')}) AS text)`;
    const part = `PARTITION BY ${keys.join(', ')}`;
    const rows = `SELECT ${[...keyRead, ...tracked, `CAST(${qi(cfg.changedOn)} AS timestamptz) AS "__d"`, '"id" AS "__rid"'].join(', ')} FROM ${qi(prefix.from)}`;
    const marked = `SELECT *, ${values} AS "__v", LAG(${values}) OVER (${part} ORDER BY "__d", "__rid") AS "__p" FROM (${rows}) AS "r" WHERE ${[...keys.map((k) => `${k} IS NOT NULL`), '"__d" IS NOT NULL'].join(' AND ')}`;
    const versions = `SELECT *, LEAD("__d") OVER (${part} ORDER BY "__d", "__rid") AS "__n", ROW_NUMBER() OVER (${part} ORDER BY "__d", "__rid") AS "__i" FROM (${marked}) AS "m" WHERE "__p" IS DISTINCT FROM "__v"`;
    const types = new Map(fieldsOf(t).map((f) => [f.key, f.type]));
    const cols = [...SYSTEM, ...types.keys()];
    const pick = cols.map((c) => (cfg.columns.includes(c) ? `CAST("v".${qi(c)} AS ${types.get(c)})` : `"s".${qi(c)}`));
    const match = key.map((k) => `CAST("s".${qi(k)} AS text) = CAST("v".${qi(k)} AS text)`).join(' AND ');
    const sql = `${prefix.with}, "__versions" AS (${versions}) INSERT INTO ${hist} (${[...cols.map(qi), '"_bf_valid_from"', '"_bf_valid_to"', '"_bf_current"'].join(', ')})`
        + ` SELECT ${[...pick, 'CASE WHEN "v"."__i" = 1 THEN NULL ELSE "v"."__d" END', '"v"."__n"', '"v"."__n" IS NULL'].join(', ')} FROM "__versions" AS "v" JOIN ${qi(state)} AS "s" ON ${match}`;
    return (await run(sql, prefix.params)).changes;
}

export type HistoryWritten = { opened: number; closed: number; backfilled: number };

/**
 * Bring the history of model table `tableId` up to the values in table `state`, in the caller's
 * transaction (the header). Answers null when the table keeps no history.
 */
export async function keepHistory(run: Run, model: unknown, tableId: string, state: string): Promise<HistoryWritten | null> {
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    const cfg = t ? historyOf(t) : null;
    if (!t || !cfg || entityStepIndex(t) < 0) return null;
    const hist = await ensureTable(run, t);
    const s = qi(state);
    const fields = fieldsOf(t).map((f) => f.key);
    const tracked = cfg.columns.filter((c) => fields.includes(c));
    const empty = (await run(`SELECT NOT EXISTS (SELECT 1 FROM ${hist}) AS empty`)).rows[0]?.empty === true;
    const backfilled = empty && cfg.changedOn ? await backfill(run, model, t, cfg as Required<HistoryConfig>, { hist, state }) : 0;
    // 1. gone
    let closed = (await run(`UPDATE ${hist} AS "h" SET "_bf_valid_to" = NOW(), "_bf_current" = FALSE WHERE "h"."_bf_current" AND NOT EXISTS (SELECT 1 FROM ${s} AS "s" WHERE "s"."id" = "h"."id")`)).changes;
    // 2. changed: the end is the change date the table carries, when it lies after the start, else now.
    const carried = cfg.changedOn && fields.includes(cfg.changedOn) ? `CAST("s".${qi(cfg.changedOn)} AS timestamptz)` : null;
    const end = carried ? `CASE WHEN ${carried} IS NOT NULL AND ${carried} <= NOW() AND ("h"."_bf_valid_from" IS NULL OR ${carried} > "h"."_bf_valid_from") THEN ${carried} ELSE NOW() END` : 'NOW()';
    closed += (await run(`UPDATE ${hist} AS "h" SET "_bf_valid_to" = ${end}, "_bf_current" = FALSE FROM ${s} AS "s" WHERE "h"."id" = "s"."id" AND "h"."_bf_current" AND (${differ(tracked, '"h"', '"s"')})`)).changes;
    // 3. a current row for every thing without one, from where its last row ended
    const cols = [...SYSTEM, ...fields].map(qi);
    const opened = (await run(`INSERT INTO ${hist} (${[...cols, '"_bf_valid_from"', '"_bf_valid_to"', '"_bf_current"'].join(', ')})`
        + ` SELECT ${[...cols.map((c) => `"s".${c}`), `(SELECT max("x"."_bf_valid_to") FROM ${hist} AS "x" WHERE "x"."id" = "s"."id")`, 'NULL', 'TRUE'].join(', ')}`
        + ` FROM ${s} AS "s" WHERE NOT EXISTS (SELECT 1 FROM ${hist} AS "h" WHERE "h"."id" = "s"."id" AND "h"."_bf_current")`)).changes;
    // 4. the other columns of the current row follow the table
    const rest = [...SYSTEM.filter((c) => c !== 'id'), ...fields.filter((f) => !tracked.includes(f))];
    if (rest.length) {
        await run(`UPDATE ${hist} AS "h" SET ${rest.map((c) => `${qi(c)} = "s".${qi(c)}`).join(', ')} FROM ${s} AS "s"`
            + ` WHERE "h"."id" = "s"."id" AND "h"."_bf_current" AND (${differ(rest.filter((c) => !c.endsWith('_at')), '"h"', '"s"')})`);
    }
    return { opened, closed, backfilled };
}

// ── Erase ───────────────────────────────────────────────────────────────────

/** The model tables that read raw table `rawId`, with history or not: a history table left by an earlier setting is erased too. */
function historyReaders(model: unknown, rawId: string): Obj[] {
    return tablesOf(model).filter((t) => isModelTable(t) && recipeRoots(model, t).inputs.includes(rawId));
}

/** True for a history table that a model table of `model` owns (a model table with its id). */
export function isOwnedHistoryTable(name: string, model: unknown): boolean {
    const id = name.slice(HISTORY_PREFIX.length);
    return isHistoryTableName(name) && tablesOf(model).some((t) => t.id === id && isModelTable(t));
}

async function present(run: Run, name: string): Promise<boolean> {
    return (await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(name)])).rows[0]?.present === true;
}

/** Erasing keys of raw table `tableId`: the history of every table of things that reads it is emptied (the header). */
export async function eraseHistoryKeys(run: Run, ctx: { tableId: string; model?: unknown }): Promise<number> {
    let n = 0;
    for (const t of historyReaders(ctx.model, ctx.tableId)) {
        const name = historyTableName(String(t.id));
        if (await present(run, name)) n += (await run(`DELETE FROM ${qi(name)}`)).changes;
    }
    return n;
}

/** Erasing a person by value: the history rows whose columns carry a subject field of raw table `tableId` and hold the value. */
export async function eraseHistorySubject(run: Run, ctx: { tableId: string; value: string; fields: readonly string[]; model?: unknown }, match: (column: string, value: string) => string): Promise<number> {
    let n = 0;
    for (const t of historyReaders(ctx.model, ctx.tableId)) {
        const name = historyTableName(String(t.id));
        if (!(await present(run, name))) continue;
        const carried = [...recipeRoots(ctx.model, t).reads].filter(([, reads]) => reads.some((r) => r.table === ctx.tableId && ctx.fields.includes(r.field))).map(([k]) => k);
        if (!carried.length) continue;
        n += (await run(`DELETE FROM ${qi(name)} WHERE ${carried.map((c) => match(`${qi(c)}::text`, ctx.value)).join(' OR ')}`, carried.map(() => ctx.value))).changes;
    }
    return n;
}

/** The plan of the recipe up to the entity step: the columns there (for the validator). */
export function columnsBeforeEntity(model: unknown, t: Obj): Array<{ key: string; type: string }> {
    const at = entityStepIndex(t);
    const shapes = planRecipe(model, t).shapes;
    return at > 0 && shapes[at - 1] ? shapes[at - 1].columns.map((c) => ({ key: c.key, type: c.type })) : [];
}
