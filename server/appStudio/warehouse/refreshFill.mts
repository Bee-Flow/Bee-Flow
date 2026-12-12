/**
 * Filling the next table of a refresh (refreshRun.mts): the guards of the recipe's steps first (a
 * join on keys that repeat stops the run with its sentence), then the rows, then the indexes and the
 * table's checks (modelChecks.mts) over what was filled.
 *
 * A recipe whose steps all keep each row on its own (from, filter, derive, join) fills in slices of
 * the first table's ids: at most STUDIO_WH_REFRESH_SLICE_ROWS rows of it per slice (default 50000;
 * 0: one statement), each slice its own transaction with at most STUDIO_WH_REFRESH_SLICE_MS
 * (default 300000; 0: only the statement time-out of the transaction). A group, union or dedupe
 * needs every row at once and fills in one statement. A recipe refreshed in parts later
 * (refreshParts.mts) fills the map of source row to key (`partsNext`) in that same statement, so the
 * map and the rows are one snapshot of the raw tables.
 *
 * STORED PER MONTH (monthParts.mts): the next table starts in the shape of the live table; after the
 * fill it takes the shape its row count asks for, its keys that Postgres cannot keep unique across
 * parts are checked, and it is analysed before the swap.
 */

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipe, firstInputOf, type RecipeSlice } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { envInt } from '../../utils/envNumber.mts';
import { runChecks, type CheckResult } from './modelChecks.mts';
import { assertKeysUnique, ensureParts, liveMonths, settleNext } from './monthParts.mts';
import { rowIdKeyOf } from './rawRows.mts';
import { nextIndexDdl, nextTableDdl, type Run, type SwapTable } from './shadowSwap.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const OWNER_ACCESS = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });
const ROW_LOCAL = ['from', 'filter', 'derive', 'join'];

/** The most rows of the first table one slice reads (0: no slices). */
export function refreshSliceRows(): number {
    return envInt('STUDIO_WH_REFRESH_SLICE_ROWS', 50000, { min: 0 });
}

/** The most milliseconds one slice may take (0: the transaction's own time-out). */
export function refreshSliceMs(): number {
    return envInt('STUDIO_WH_REFRESH_SLICE_MS', 300000, { min: 0 });
}

/** A recipe stopped by one of its guards: the sentence says which step and why. */
export class RecipeGuardError extends Error {
    code: string;
    constructor(code: string, message: string) { super(message); this.code = code; }
}

export type FillDeps = {
    /** One app transaction of the kind `load`. */
    transaction<T>(fn: (run: Run) => Promise<T>): Promise<T>;
    /** Beat between slices: false when the run must stop. */
    beat(rows: number): Promise<boolean>;
    /** The map of a keyed recipe, filled with its rows in the same statement (refreshParts.mts); none without it. */
    partsNext?: PartsNext | null;
};

export type FillResult = { rows: number; checks: CheckResult[]; stopped: boolean };

/** The map beside the next table (refreshParts.mts partsNextFill): its DDL, the INSERT that fills it, its index. */
export type PartsNext = { ddl: string[]; sql: string; params: unknown[]; index: string };

const sliceable = (t: Obj): boolean => {
    const steps = isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : [];
    return steps.every((s) => isObject(s) && Object.keys(s).length === 1 && ROW_LOCAL.includes(Object.keys(s)[0]));
};

function insertSql(table: SwapTable, selectSql: string): string {
    const cols = ['"id"', '"created_at"', '"updated_at"', '"created_by"', ...table.fields.map((f) => qi(f.key)), '"org_id"'];
    return `INSERT INTO ${qi(nextTableName(table.id))} (${cols.join(', ')}) SELECT q.*, ? FROM (${selectSql}) AS q`;
}

export async function runGuards(run: Run, model: Obj, t: Obj): Promise<void> {
    for (const g of compileRecipe(model, t, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t) }).guards) {
        const n = Number((await run(g.sql, g.params)).rows[0]?.n ?? 0);
        if (n > 0) throw new RecipeGuardError(g.code, g.message);
    }
}

/** The id that ends the next slice of `first` after `after` (null: no rows are left). */
async function sliceEnd(run: Run, first: string, after: string | null, rows: number): Promise<string | null> {
    const where = after === null ? '' : ' WHERE "id" > ?';
    const { rows: out } = await run(`SELECT max("id") AS up FROM (SELECT "id" FROM ${qi(first)}${where} ORDER BY "id" LIMIT ${Math.floor(rows)}) AS "s"`, after === null ? [] : [after]);
    const up = out[0]?.up;
    return up === null || up === undefined ? null : String(up);
}

async function fillSlices(model: Obj, t: Obj, table: SwapTable, orgId: string | null, deps: FillDeps): Promise<{ rows: number; stopped: boolean }> {
    const first = firstInputOf(model, t) as unknown as Obj;
    const per = refreshSliceRows();
    const ms = refreshSliceMs();
    let after: string | null = null;
    let rows = 0;
    for (;;) {
        const step = await deps.transaction(async (run) => {
            const upTo = await sliceEnd(run, String(first.key), after, per);
            if (upTo === null) return null;
            if (ms > 0) await run(`SET LOCAL statement_timeout = ${Math.floor(ms)}`);
            const slice: RecipeSlice = { after, upTo };
            const compiled = compileRecipe(model, t, { access: OWNER_ACCESS, slice, rowIdKey: rowIdKeyOf(t) });
            return { upTo, n: (await run(insertSql(table, compiled.sql), [orgId, ...compiled.params])).changes };
        });
        if (!step) return { rows, stopped: false };
        rows += step.n;
        after = step.upTo;
        if (!(await deps.beat(rows))) return { rows, stopped: true };
    }
}

/** Fill the next table of `t` (the header says how); a guard that stops it throws RecipeGuardError. */
export async function fillNext(model: Obj, t: Obj, table: SwapTable, orgId: string | null, deps: FillDeps): Promise<FillResult> {
    const partsNext = deps.partsNext ?? null;
    // A recipe with a key step never fills in slices (sliceable), so its map fills with its rows.
    const sliced = !partsNext && refreshSliceRows() > 0 && sliceable(t) && firstInputOf(model, t) !== null;
    let rows = 0;
    await deps.transaction(async (run) => {
        await runGuards(run, model, t);
        // The shape the live table has; settleNext changes it after the fill when the rows ask for another.
        const months = await liveMonths(run, table);
        for (const sql of nextTableDdl(table, months !== null)) await run(sql);
        if (months && table.months) await ensureParts(run, nextTableName(table.id), 'next', { id: table.id, f: table.months }, months);
        for (const sql of partsNext?.ddl ?? []) await run(sql);
        if (!sliced) {
            const compiled = compileRecipe(model, t, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t) });
            // One statement, one snapshot: the map's INSERT runs as a part of the rows' (a data-modifying WITH).
            const sql = partsNext ? `WITH "_bf_p" AS (${partsNext.sql}) ${insertSql(table, compiled.sql)}` : insertSql(table, compiled.sql);
            rows = (await run(sql, [...(partsNext?.params ?? []), orgId, ...compiled.params])).changes;
            if (partsNext) await run(partsNext.index);
        }
    });
    if (sliced) {
        const out = await fillSlices(model, t, table, orgId, deps);
        if (out.stopped) return { rows: out.rows, checks: [], stopped: true };
        rows = out.rows;
    }
    const checks = await deps.transaction(async (run) => {
        const monthly = await settleNext(run, table, rows);
        for (const sql of nextIndexDdl(table, monthly)) await run(sql);
        if (monthly && table.months) {
            await assertKeysUnique(run, nextTableName(table.id), table, table.months);
            await run(`ANALYZE ${qi(nextTableName(table.id))}`);
        }
        return runChecks(run, model, t, nextTableName(table.id));
    });
    return { rows, checks, stopped: false };
}
