/**
 * "Rebuild from … to …": the owner reprocesses one period of a model table that has a date field,
 * after a correction at the source or a changed step. The rows of that period go and come back from
 * the raw rows, in one transaction; the live rows of other periods stay as they are.
 *
 *   previewPeriod      (periodRebuildView.mts) how many rows the period holds now, and how many it would hold after (counted
 *                      as the owner, read-only; null when the count takes longer than a preview may)
 *   queuePeriodRebuild (periodRebuildView.mts) a refresh job with the trigger `rebuild` and the period as its payload (one
 *                      job per table at a time: a refresh queued or running answers 409 refresh_busy,
 *                      held rows 409 held_waiting); audited
 *   rebuildPeriodIn    the job's work, in the caller's transaction (refreshRun.mts runs it): the
 *                      recipe made again, kept to the rows whose date lies in the period, and the rows
 *                      the period held before (by id, so a row that moved out of it is not lost); the
 *                      rows of the period and those ids go, the new rows come in; the checks run (of
 *                      one row at a time over the rows written, the others over the table) and a
 *                      failing "block" check undoes it all. On a table stored per month by the
 *                      period's date, whole months are built as parts and swapped in (monthRebuild.mts)
 *
 * The period is a whole day range, `from` and `to` both included (a date and time field: from the
 * start of `from` to the end of `to`). A rebuild changes rows outside what the last refresh read, so a
 * table refreshed in parts by key (refreshParts.mts) refreshes whole the next time.
 */

import { compileRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { eraseMarksOf } from './erase.mts';
import { runChecks, type CheckResult } from './modelChecks.mts';
import { intoMonths, monthlyBy } from './monthParts.mts';
import { swapMonths, wholeMonths } from './monthRebuild.mts';
import { rowIdKeyOf } from './rawRows.mts';
import { readState, dropState, writeState, T_ROWS } from './refreshParts.mts';
import { runGuards } from './refreshFill.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const OWNER_ACCESS = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });

export const REBUILD_TRIGGER = 'rebuild';
export type Period = { field: string; from: string; to: string };

const DIGITS = [0, 1, 2, 3, 5, 6, 8, 9];
/** A day as YYYY-MM-DD that exists on the calendar (compared by its characters, never by a pattern over request text). */
export function isDay(v: unknown): v is string {
    if (typeof v !== 'string' || v.length !== 10 || v[4] !== '-' || v[7] !== '-') return false;
    if (DIGITS.some((i) => v[i] < '0' || v[i] > '9')) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The date fields of a model table: the fields a period can be rebuilt by. */
export function periodFields(t: Obj): Array<{ key: string; name: string; type: string }> {
    return (Array.isArray(t.fields) ? t.fields.filter(isObject) : [])
        .filter((f) => f.type === 'date' || f.type === 'datetime')
        .map((f) => ({ key: String(f.key), name: String(f.name ?? f.key), type: String(f.type) }));
}

/** A period as a job's payload holds it, or null. */
export function periodOf(payload: unknown): Period | null {
    if (!isObject(payload) || typeof payload.field !== 'string' || !isDay(payload.from) || !isDay(payload.to)) return null;
    return { field: payload.field, from: payload.from, to: payload.to };
}

/** The condition "the date of `alias` lies in the period", its two values bound. */
export function inPeriod(alias: string, p: Period): { sql: string; params: unknown[] } {
    const col = `${qi(alias)}.${qi(p.field)}`;
    return { sql: `(${col} >= CAST(? AS date) AND ${col} < CAST(? AS date) + 1)`, params: [p.from, p.to] };
}

/** The rows the period holds after a rebuild: the recipe's rows in the period, and the rows it held before (the header). */
export function rebuiltRowsSql(model: unknown, t: Obj, p: Period): { sql: string; params: unknown[] } {
    const compiled = compileRecipe(model, t, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t) });
    const q = inPeriod('q', p);
    const l = inPeriod('l', p);
    return {
        sql: `SELECT "q".* FROM (${compiled.sql}) AS "q" WHERE ${q.sql} OR "q"."id" IN (SELECT "l"."id" FROM ${qi(String(t.key))} AS "l" WHERE ${l.sql})`,
        params: [...compiled.params, ...q.params, ...l.params],
    };
}

/** Rows a "block" check refused after a rebuild of a period: undone, the table keeps its rows. */
export class PeriodHeld extends Error {
    checks: CheckResult[];
    constructor(checks: CheckResult[]) { super('A check failed on the rebuilt rows.'); this.checks = checks; }
}

export type PeriodResult = { inserted: number; deleted: number; rows: number | null; checks: CheckResult[] };

/**
 * The rows of the period go and the rebuilt ones come in: on a table stored per month by the period's
 * date field, whole months are swapped in as parts (monthRebuild.mts); otherwise in place, with a part
 * for a new month and the keys checked when the table is stored per month.
 */
async function writePeriod(run: Run, at: { table: SwapTable; orgId: string | null }, p: Period, cols: string[]): Promise<{ inserted: number; deleted: number }> {
    const { table } = at;
    const live = qi(table.key);
    const by = await monthlyBy(run, table.key);
    const months = wholeMonths(p, by);
    if (by && months) return swapMonths(run, table, { rows: T_ROWS, cols, orgId: at.orgId, by, months });
    const period = inPeriod('l', p);
    const deleted = (await run(`DELETE FROM ${live} AS "l" WHERE ${period.sql} OR "l"."id" IN (SELECT "id" FROM "${T_ROWS}")`, period.params)).changes;
    const after = await intoMonths(run, table, T_ROWS);
    const inserted = (await run(`INSERT INTO ${live} (${[...cols, '"org_id"'].join(', ')}) SELECT ${cols.join(', ')}, ? FROM "${T_ROWS}"`, [at.orgId])).changes;
    await after?.();
    return { inserted, deleted };
}

/** The rebuild of a period, in the caller's transaction (the header). */
export async function rebuildPeriodIn(run: Run, at: { model: Obj; t: Obj; table: SwapTable; orgId: string | null }, p: Period): Promise<PeriodResult> {
    const { model, t, table } = at;
    const live = qi(String(t.key));
    // An erase in flight finishes first; one that comes later waits for this transaction (erase.mts).
    await eraseMarksOf(run, recipeRoots(model, t).inputs, { lock: true });
    await runGuards(run, model, t);
    const cols = ['"id"', '"created_at"', '"updated_at"', '"created_by"', ...table.fields.map((f) => qi(f.key))];
    const rebuilt = rebuiltRowsSql(model, t, p);
    await run(`CREATE TEMP TABLE "${T_ROWS}" (LIKE ${live}) ON COMMIT DROP`);
    await run(`INSERT INTO "${T_ROWS}" (${cols.join(', ')}) SELECT * FROM (${rebuilt.sql}) AS "r"`, rebuilt.params);
    const { inserted, deleted } = await writePeriod(run, at, p, cols);
    const checks = await runChecks(run, model, t, { rows: T_ROWS, whole: String(t.key) });
    if (checks.some((c) => c.failing > 0 && c.severity === 'block')) throw new PeriodHeld(checks);
    const state = await readState(run, String(t.id));
    let rows: number | null = null;
    if (state?.keyed) await dropState(run, String(t.id));
    else if (state) {
        rows = Math.max(0, state.rows - deleted + inserted);
        await writeState(run, t, { sig: state.sig, rows, marks: state.marks, erase: state.erase, keyed: false });
    }
    return { inserted, deleted, rows, checks };
}
