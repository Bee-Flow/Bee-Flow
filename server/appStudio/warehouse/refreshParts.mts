/**
 * A refresh IN PARTS: the rows of a model table that the raw rows changed since its last refresh
 * touch are made again and merged into the LIVE table by key, in one transaction, instead of the
 * whole table built next to it and swapped in (refreshRun.mts). Which recipes may be refreshed so is
 * the rule of core/dataEngine/recipeIncremental.mts; this module decides per run and does it.
 *
 * WHEN (decideParts, read at the start of every refresh; the first reason that holds makes it whole,
 * and the run record says which: `refreshMode`):
 *   - STUDIO_WH_PARTS_MIN_ROWS is above 0 (default 100000) and the table has at least that many rows
 *   - the recipe qualifies, and has not changed since the last refresh (a digest of its steps, its
 *     fields and the fields of the raw tables it reads), nor has the live table or a raw table been
 *     replaced (their oids)
 *   - no erase ran on a raw table it reads since (the erase marks, erase.mts), no rows wait for the
 *     owner (a held next table), and the refresh was not queued by an erase
 *   - the table keeps its shape: stored per month or plain, as its rows ask (monthParts.mts); a
 *     merge into a table stored per month makes the parts of new months and checks its keys
 *   - no load of a raw table it reads that was queued before this refresh is still queued or running
 *   - no table it joins changed since (its rows carry the run that changed them)
 *   - at most STUDIO_WH_PARTS_MAX_SHARE percent of the rows changed (default 50; 0: no cap)
 *
 * WHAT CHANGED. Every raw row carries the run (the data job id) that last wrote it, a tombstone too
 * (`_bf_run`). The state of a model table (`_bf_refresh_state`, written in the transaction that
 * changed its rows) keeps the run up to which the last refresh read: every load of the table
 * queued before that refresh had finished. The changed rows are those with a run after it and up to
 * this refresh's own job id; a load that comes later has a higher id and is the next refresh's.
 *
 * HOW (mergeInParts, one transaction):
 *   rows    a recipe whose rows are source rows: the model rows of the changed source rows go (by id,
 *           or by the id before the colon after an unpivot), and the changed rows that still pass
 *           the steps come back. A deleted source row (a tombstone) does not come back.
 *   keyed   a recipe with a group, a table of things or a dedupe: the map `_bf_parts_<tableId>` keeps
 *           for every source row the key it belongs to (the keyed digest the step makes its id from).
 *           The keys the changed rows had and have now are made again from all their source rows,
 *           their old model rows go, the new ones come in, and the map is brought up to date. A source
 *           row a load after this refresh already changed again is left out until the next refresh
 *           (it is the next refresh's), so the map stays the truth of the live table.
 * Then the checks: those of one row at a time over the rows written, the others (unique, grain,
 * row count) over the whole table. A failing "block" check undoes the merge, and the refresh runs
 * whole, so the new rows wait for the owner as always (refreshRun.mts). The learned and declared
 * indexes stay as they are: no swap. A merge that wrote more than STUDIO_WH_PARTS_ANALYZE_SHARE
 * percent of the rows (default 10; 0: every merge) analyses the table after it.
 *
 * A whole refresh of a qualifying recipe writes the state in its swap transaction, and fills the
 * map of a keyed recipe in the same statement as its rows (one snapshot), next to the next table
 * (`_bf_parts_next_<tableId>`), swapped in with it.
 */

import { createHash } from 'node:crypto';

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { compileRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { compilePartKeys, incrementalPlan, type IncrementalPlan, type RecipeWholeReason } from '../../core/dataEngine/recipeIncremental.mts';
import { envInt } from '../../utils/envNumber.mts';
import { assertRegisteredTable, eraseMarksOf } from './erase.mts';
import { runChecks, type CheckResult } from './modelChecks.mts';
import { intoMonths, monthFieldOf, shapeChanges } from './monthParts.mts';
import { rowIdKeyOf } from './rawRows.mts';
import { wholeMode, type RefreshMode, type RunWholeReason } from './refreshModes.mts';
import type { Run, SwapTable } from './shadowSwap.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

const OWNER_ACCESS = (): { where: string; params: unknown[] } => ({ where: '1=1', params: [] });

/** The fewest rows a model table has before a refresh may go in parts (0: never). */
export function partsMinRows(): number {
    return envInt('STUDIO_WH_PARTS_MIN_ROWS', 100000, { min: 0 });
}

/** The largest share of the rows (percent) that may have changed for a refresh in parts (0: no cap). */
export function partsMaxShare(): number {
    return envInt('STUDIO_WH_PARTS_MAX_SHARE', 50, { min: 0 });
}

/** A merge that wrote more than this share of the rows (percent) analyses the table after it (0: every merge). */
export function partsAnalyzeShare(): number {
    return envInt('STUDIO_WH_PARTS_ANALYZE_SHARE', 10, { min: 0 });
}

// ── The state ───────────────────────────────────────────────────────────────

export const STATE_TABLE = '_bf_refresh_state';
const STATE_DDL = `CREATE TABLE IF NOT EXISTS "${STATE_TABLE}" (
    table_id TEXT PRIMARY KEY,
    sig TEXT NOT NULL,
    live_oid BIGINT,
    rows BIGINT NOT NULL DEFAULT 0,
    marks JSONB NOT NULL,
    erase BIGINT NOT NULL DEFAULT 0,
    keyed BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

/** Per raw table it reads (by id): the run up to which the last refresh read, and the table's oid. */
type Marks = Record<string, { run: number; oid: number | null }>;
export type RefreshState = { sig: string; liveOid: number | null; rows: number; marks: Marks; erase: number; keyed: boolean };

/** The map of a model table refreshed in parts, and the one beside its next table. */
export const partsTableName = (tableId: string): string => `_bf_parts_${tableId}`;
export const partsNextName = (tableId: string): string => `_bf_parts_next_${tableId}`;
const partsPk = (tableId: string, next: boolean): string => `pk_parts_${next ? 'next_' : ''}${tableId}`;
const partsIx = (tableId: string, next: boolean): string => `ix_parts_${next ? 'next_' : ''}${tableId}`;

async function ensureState(run: Run): Promise<void> {
    assertRegisteredTable(STATE_TABLE);
    await run(STATE_DDL);
}

const num = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

async function oidOf(run: Run, key: string): Promise<number | null> {
    const { rows } = await run('SELECT CAST(CAST(to_regclass(?) AS oid) AS bigint) AS oid', [qi(key)]);
    return num(rows[0]?.oid);
}

export async function readState(run: Run, tableId: string): Promise<RefreshState | null> {
    await ensureState(run);
    const { rows } = await run(`SELECT sig, live_oid, rows, marks, erase, keyed FROM "${STATE_TABLE}" WHERE table_id = ?`, [tableId]);
    const r = rows[0];
    if (!r) return null;
    const marks = typeof r.marks === 'string' ? JSON.parse(r.marks) as Marks : (r.marks as Marks);
    return { sig: String(r.sig), liveOid: num(r.live_oid), rows: num(r.rows) ?? 0, marks: isObject(marks) ? marks : {}, erase: num(r.erase) ?? 0, keyed: r.keyed === true };
}

/** Forget the state of a model table (its next refresh is whole); the maps go too. */
export async function dropState(run: Run, tableId: string): Promise<void> {
    await ensureState(run);
    await run(`DELETE FROM "${STATE_TABLE}" WHERE table_id = ?`, [tableId]);
    await run(`DROP TABLE IF EXISTS ${qi(partsTableName(tableId))}`);
    await run(`DROP TABLE IF EXISTS ${qi(partsNextName(tableId))}`);
}

/** The raw tables a qualifying recipe reads, with their keys. */
function inputsOf(model: unknown, plan: Extract<IncrementalPlan, { ok: true }>): Array<{ id: string; key: string }> {
    return [plan.from.id, ...plan.joined].map((id) => ({ id, key: String(tablesOf(model).find((t) => t.id === id)?.key ?? '') }));
}

/** The digest of what the rows of a model table are made from: its steps, its fields and keys, the fields of the raw tables it reads. */
export function recipeSig(model: unknown, t: Obj): string {
    const recipe = isObject(t.recipe) ? { steps: t.recipe.steps, materialize: t.recipe.materialize ?? null } : null;
    const fieldsOf = (x: Obj | undefined): unknown[] => (x && Array.isArray(x.fields) ? x.fields.filter(isObject).map((f) => [f.key, f.type, f.subtype ?? null, f.number ?? null]) : []);
    const roots = recipeRoots(model, t).inputs.slice().sort();
    const inputs = roots.map((id) => { const x = tablesOf(model).find((y) => y.id === id); return [id, x?.key ?? null, fieldsOf(x)]; });
    return createHash('sha256').update(JSON.stringify({ recipe, fields: fieldsOf(t), keys: t.keys ?? null, inputs })).digest('hex');
}

/** The marks a refresh leaves: every raw table it reads, read up to run `upTo`. */
async function marksOf(run: Run, inputs: Array<{ id: string; key: string }>, upTo: number): Promise<Marks> {
    const out: Marks = {};
    for (const i of inputs) out[i.id] = { run: upTo, oid: await oidOf(run, i.key) };
    return out;
}

/** Write the state of a model table after a refresh changed its rows (in that refresh's transaction). */
export async function writeState(run: Run, t: Obj, s: { sig: string; rows: number; marks: Marks; erase: number; keyed: boolean }): Promise<void> {
    await ensureState(run);
    const liveOid = await oidOf(run, String(t.key));
    await run(`INSERT INTO "${STATE_TABLE}" (table_id, sig, live_oid, rows, marks, erase, keyed, updated_at) VALUES (?, ?, ?, ?, CAST(? AS jsonb), ?, ?, NOW())
        ON CONFLICT (table_id) DO UPDATE SET sig = EXCLUDED.sig, live_oid = EXCLUDED.live_oid, rows = EXCLUDED.rows, marks = EXCLUDED.marks,
            erase = EXCLUDED.erase, keyed = EXCLUDED.keyed, updated_at = NOW()`,
    [String(t.id), s.sig, liveOid, s.rows, JSON.stringify(s.marks), s.erase, s.keyed]);
}

// ── What a whole refresh does for the next one ──────────────────────────────

/** Whether refreshes in parts are possible for this table at all (the setting and the recipe). */
export function partsPlanOf(model: unknown, t: Obj): IncrementalPlan | null {
    return partsMinRows() > 0 ? incrementalPlan(model, t) : null;
}

/** The DDL of the map beside the next table, and the statement that fills it (with the rows, one snapshot). */
export function partsNextFill(model: unknown, t: Obj, plan: IncrementalPlan | null): { ddl: string[]; sql: string; params: unknown[]; index: string } | null {
    if (!plan?.ok || !plan.part) return null;
    const id = String(t.id);
    const name = qi(partsNextName(id));
    const keys = compilePartKeys(model, t, plan.part, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t) });
    return {
        ddl: [`DROP TABLE IF EXISTS ${name}`, `CREATE TABLE ${name} ("src" TEXT NOT NULL, "part" TEXT NOT NULL, CONSTRAINT ${qi(partsPk(id, true))} PRIMARY KEY ("src"))`],
        sql: `INSERT INTO ${name} ("src", "part") SELECT "src", "part" FROM (${keys.sql}) AS "pq"`,
        params: keys.params,
        index: `CREATE INDEX ${qi(partsIx(id, true))} ON ${name} ("part")`,
    };
}

/**
 * In the swap transaction of a whole refresh: the map beside the next table becomes the map, and
 * the state says how far the refresh read (`upTo`), or goes when the recipe does not qualify.
 */
export async function afterWholeSwap(run: Run, model: unknown, t: Obj, o: { plan: IncrementalPlan | null; upTo: number | null; rows: number; erase: number }): Promise<void> {
    const id = String(t.id);
    const { plan, upTo } = o;
    if (!plan?.ok || upTo === null) { await dropState(run, id); return; }
    await run(`DROP TABLE IF EXISTS ${qi(partsTableName(id))}`);
    const present = (await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(partsNextName(id))])).rows[0]?.present === true;
    if (plan.part && !present) { await dropState(run, id); return; }
    if (plan.part) {
        await run(`ALTER TABLE ${qi(partsNextName(id))} RENAME TO ${qi(partsTableName(id))}`);
        await run(`ALTER TABLE ${qi(partsTableName(id))} RENAME CONSTRAINT ${qi(partsPk(id, true))} TO ${qi(partsPk(id, false))}`);
        await run(`ALTER INDEX ${qi(partsIx(id, true))} RENAME TO ${qi(partsIx(id, false))}`);
    }
    await writeState(run, t, { sig: recipeSig(model, t), rows: o.rows, marks: await marksOf(run, inputsOf(model, plan), upTo), erase: o.erase, keyed: !!plan.part });
}

// ── The decision ────────────────────────────────────────────────────────────

export type PartsDecision =
    | { parts: true; plan: Extract<IncrementalPlan, { ok: true }>; state: RefreshState; upTo: number; changed: number }
    | { parts: false; mode: RefreshMode };

export type DecideInput = {
    model: unknown; t: Obj; plan: IncrementalPlan | null; jobId: string; trigger: string | null;
    /** The lowest id of a load of a raw table it reads, queued before this refresh and not finished; null: none. */
    openBelow: number | null;
};

/** The run up to which a refresh reads: its own job id, or just below the oldest load still open (the header). */
export function upToOf(jobId: string, openBelow: number | null): number | null {
    const own = Number(jobId);
    if (!Number.isSafeInteger(own) || own <= 0) return null;
    return openBelow !== null && openBelow <= own ? openBelow - 1 : own;
}

/** Whether a changed table it joins, a replaced table or a missing mark makes the refresh whole. */
async function inputsMoved(run: Run, model: unknown, plan: Extract<IncrementalPlan, { ok: true }>, state: RefreshState, upTo: number): Promise<RefreshMode | null> {
    for (const input of inputsOf(model, plan)) {
        const mark = state.marks[input.id];
        if (!mark || mark.oid !== (await oidOf(run, input.key))) return wholeMode('replaced');
        if (input.id === plan.from.id) continue;
        const { rows } = await run(`SELECT EXISTS (SELECT 1 FROM ${qi(input.key)} WHERE "_bf_run" > ? AND "_bf_run" <= ?) AS moved`, [mark.run, upTo]);
        if (rows[0]?.moved === true) return wholeMode('joined_changed', { table: String(tablesOf(model).find((x) => x.id === input.id)?.name ?? input.key) });
    }
    return null;
}

/** Why this refresh may not go in parts before any row is counted, or null (the header). */
async function stateBlock(run: Run, i: DecideInput, plan: Extract<IncrementalPlan, { ok: true }>, state: RefreshState | null): Promise<RefreshMode | null> {
    const { model, t } = i;
    if (i.trigger === 'erase') return wholeMode('erased');
    if (!state) return wholeMode('first');
    if (state.sig !== recipeSig(model, t)) return wholeMode('recipe_changed');
    if (state.liveOid === null || state.liveOid !== (await oidOf(run, String(t.key)))) return wholeMode('replaced');
    if ((await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(nextTableName(String(t.id)))])).rows[0]?.present === true) return wholeMode('held');
    if (state.keyed && (await oidOf(run, partsTableName(String(t.id)))) === null) return wholeMode('replaced');
    if ((await eraseMarksOf(run, recipeRoots(model, t).inputs)) !== state.erase) return wholeMode('erased');
    if (await shapeChanges(run, { key: String(t.key), months: monthFieldOf(t) ?? undefined }, state.rows)) return wholeMode('storage');
    if (state.rows < partsMinRows()) return wholeMode('small', { n: state.rows });
    if (i.openBelow !== null) return wholeMode('load_running');
    return null;
}

/** Whether this refresh goes in parts, and when it does, over how many changed rows (the header). */
export async function decideParts(run: Run, i: DecideInput): Promise<PartsDecision> {
    const { plan } = i;
    if (!plan) return { parts: false, mode: wholeMode('parts_off') };
    if (!plan.ok) return { parts: false, mode: wholeMode(plan.reason) };
    const upTo = upToOf(i.jobId, null);
    const state = await readState(run, String(i.t.id));
    const blocked = upTo === null ? wholeMode('first') : await stateBlock(run, i, plan, state);
    if (blocked) return { parts: false, mode: blocked };
    const s = state as RefreshState;
    const moved = await inputsMoved(run, i.model, plan, s, upTo as number);
    if (moved) return { parts: false, mode: moved };
    const last = s.marks[plan.from.id].run;
    const { rows } = await run(`SELECT count(*) AS n FROM ${qi(plan.from.key)} WHERE "_bf_run" > ? AND "_bf_run" <= ?`, [last, upTo]);
    const changed = Number(rows[0]?.n ?? 0);
    const share = partsMaxShare();
    if (share > 0 && changed * 100 > s.rows * share) return { parts: false, mode: wholeMode('many_changed', { n: changed }) };
    return { parts: true, plan, state: s, upTo: upTo as number, changed };
}

// ── The merge ───────────────────────────────────────────────────────────────

/**
 * A merge that cannot stand: a "block" check failed on what it wrote, or an erase overtook it. Its
 * transaction is undone, and the refresh runs whole (the header), with `mode` as its reason.
 */
export class PartsFallback extends Error {
    mode: RefreshMode;
    constructor(mode: RefreshMode) { super(mode.text); this.mode = mode; }
}

export type MergeResult = { inserted: number; deleted: number; rows: number; checks: CheckResult[] };

const T_CHANGED = '_bf_t_changed';
const T_NEWPARTS = '_bf_t_newparts';
const T_PARTS = '_bf_t_parts';
export const T_ROWS = '_bf_t_rows';

/** The columns of a model table in the order a refresh writes them (the org last). */
const columnsOf = (table: SwapTable): string[] => ['"id"', '"created_at"', '"updated_at"', '"created_by"', ...table.fields.map((f) => qi(f.key))];

/** The model rows of the recipe over the source rows `restrict` keeps, into a table of the transaction's own (`T_ROWS`). */
async function fillRows(run: Run, at: MergeAt, restrict: { sql: string; params: unknown[] }): Promise<void> {
    const rows = compileRecipe(at.model, at.t, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(at.t), restrict });
    const cols = columnsOf(at.table);
    await run(`CREATE TEMP TABLE "${T_ROWS}" (LIKE ${qi(String(at.table.key))}) ON COMMIT DROP`);
    await run(`INSERT INTO "${T_ROWS}" (${cols.join(', ')}) SELECT * FROM (${rows.sql}) AS "q"`, rows.params);
}

/** The model rows to make again, and which live rows go, for a keyed recipe (the header, keyed). */
async function keyedRows(run: Run, at: MergeAt, d: Extract<PartsDecision, { parts: true }>): Promise<string> {
    const { model, t } = at;
    const part = d.plan.part as NonNullable<typeof d.plan.part>;
    const map = qi(partsTableName(String(t.id)));
    const from = qi(d.plan.from.key);
    // A source row a later load already changed again is the next refresh's (the header).
    const settled = { sql: `NOT EXISTS (SELECT 1 FROM ${from} AS "x" WHERE "x"."id" = "r"."id" AND "x"."_bf_run" > ?)`, params: [d.upTo] };
    const changed = `"r"."id" IN (SELECT "id" FROM "${T_CHANGED}")`;
    const keys = compilePartKeys(model, t, part, { access: OWNER_ACCESS, rowIdKey: rowIdKeyOf(t), restrict: { sql: `${changed} AND ${settled.sql}`, params: settled.params } });
    await run(`CREATE TEMP TABLE "${T_NEWPARTS}" ("src" TEXT, "part" TEXT) ON COMMIT DROP`);
    await run(`INSERT INTO "${T_NEWPARTS}" ("src", "part") SELECT "src", "part" FROM (${keys.sql}) AS "pq"`, keys.params);
    await run(`CREATE TEMP TABLE "${T_PARTS}" ("part" TEXT PRIMARY KEY) ON COMMIT DROP`);
    await run(`INSERT INTO "${T_PARTS}" ("part") SELECT "part" FROM ${map} WHERE "src" IN (SELECT "id" FROM "${T_CHANGED}") UNION SELECT "part" FROM "${T_NEWPARTS}"`);
    const members = `("r"."id" IN (SELECT "src" FROM ${map} WHERE "part" IN (SELECT "part" FROM "${T_PARTS}")) OR ${changed})`;
    await fillRows(run, at, { sql: `${members} AND ${settled.sql}`, params: settled.params });
    const made = `"id" IN (SELECT "id" FROM "${T_ROWS}")`;
    // A group's and a table of things' rows have the key as their id; a dedupe keeps one of the key's source rows.
    return part.kind === 'dedupe'
        ? `"id" IN (SELECT "src" FROM ${map} WHERE "part" IN (SELECT "part" FROM "${T_PARTS}")) OR "id" IN (SELECT "id" FROM "${T_CHANGED}") OR ${made}`
        : `"id" IN (SELECT "part" FROM "${T_PARTS}") OR ${made}`;
}

/** The model rows to make again, and which live rows go, for a recipe whose rows are source rows. */
async function sourceRows(run: Run, at: MergeAt, d: Extract<PartsDecision, { parts: true }>): Promise<string> {
    await fillRows(run, at, { sql: `"r"."id" IN (SELECT "id" FROM "${T_CHANGED}")`, params: [] });
    return d.plan.splitIds ? `split_part("id", ':', 1) IN (SELECT "id" FROM "${T_CHANGED}")` : `"id" IN (SELECT "id" FROM "${T_CHANGED}")`;
}

export type MergeAt = { model: unknown; t: Obj; table: SwapTable; orgId: string | null };

/**
 * The merge of a refresh in parts, inside the caller's transaction (the header): answers what it
 * wrote; throws PartsHeld when a "block" check fails (the caller's transaction is then undone).
 */
export async function mergeInParts(run: Run, at: MergeAt, d: Extract<PartsDecision, { parts: true }>): Promise<MergeResult> {
    const { model, t, table } = at;
    const live = qi(String(t.key));
    // An erase raises its marks first: one in flight waits for this merge, one that ran since the decision undoes it.
    if ((await eraseMarksOf(run, recipeRoots(model, t).inputs, { lock: true })) !== d.state.erase) throw new PartsFallback(wholeMode('erased'));
    const last = d.state.marks[d.plan.from.id].run;
    await run(`CREATE TEMP TABLE "${T_CHANGED}" ("id" TEXT PRIMARY KEY) ON COMMIT DROP`);
    await run(`INSERT INTO "${T_CHANGED}" ("id") SELECT "id" FROM ${qi(d.plan.from.key)} WHERE "_bf_run" > ? AND "_bf_run" <= ?`, [last, d.upTo]);
    const goes = d.plan.part ? await keyedRows(run, at, d) : await sourceRows(run, at, d);
    const deleted = (await run(`DELETE FROM ${live} WHERE ${goes}`)).changes;
    const cols = columnsOf(table);
    const months = await intoMonths(run, table, T_ROWS);
    const inserted = (await run(`INSERT INTO ${live} (${[...cols, '"org_id"'].join(', ')}) SELECT ${cols.join(', ')}, ? FROM "${T_ROWS}"`, [at.orgId])).changes;
    await months?.();
    if (d.plan.part) {
        const map = qi(partsTableName(String(t.id)));
        await run(`DELETE FROM ${map} WHERE "src" IN (SELECT "id" FROM "${T_CHANGED}")`);
        await run(`INSERT INTO ${map} ("src", "part") SELECT "src", "part" FROM "${T_NEWPARTS}"`);
    }
    const checks = await runChecks(run, model, t, { rows: T_ROWS, whole: String(t.key) });
    if (checks.some((c) => c.failing > 0 && c.severity === 'block')) throw new PartsFallback(wholeMode('parts_check'));
    const rows = Math.max(0, d.state.rows - deleted + inserted);
    await writeState(run, t, { sig: d.state.sig, rows, marks: await marksOf(run, inputsOf(model, d.plan), d.upTo), erase: d.state.erase, keyed: !!d.plan.part });
    return { inserted, deleted, rows, checks };
}

/** Whether a merge wrote enough of the table to analyse it after (STUDIO_WH_PARTS_ANALYZE_SHARE). */
export function analyseAfterMerge(m: { inserted: number; deleted: number; rows: number }): boolean {
    const share = partsAnalyzeShare();
    return share === 0 || (m.inserted + m.deleted) * 100 > Math.max(1, m.rows) * share;
}
