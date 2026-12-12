/**
 * The comparison of a changed recipe with the table it would replace, in the hook before the swap
 * (warehouse/shadowSwap.mts registerBeforeSwap). A refresh that rebuilds a model table from a recipe
 * that is not the one the live table was built from lays the candidate next to the live table and
 * compares them: the number of rows, and per group of one column the number of rows and the sum of
 * each number field. It answers COUNTS only: how many groups there are, how many shifted, never the
 * name of a group or a value of a row, in the run, the log or anywhere else.
 *
 *   which recipe built a table   the live table carries a hash of its recipe and fields, and one of its
 *                                fields alone, as its comment (`bf-recipe:<hash>:<fields hash>`); the
 *                                candidate gets the hashes it was built from, and they move to the live
 *                                name at the swap. A table without them (made before this) counts as
 *                                unchanged, and a refresh of the same recipe is a refresh of new data:
 *                                it is not compared.
 *   a new shape                  a recipe that changes the table's columns (a column added, removed,
 *                                renamed or of another type, a group step) is the owner's new design of
 *                                the table, not a shift of its numbers: it starts a new baseline and is
 *                                not compared. Only a recipe that keeps the columns and changes the rows
 *                                (a filter, a join, another formula for a column) is compared.
 *   what is compared             the group column is the first column of the table's first declared key,
 *                                else its first text or choice field; without one, the rows only.
 *                                At most STUDIO_APP_RECONCILE_GROUPS groups are read (default 100000;
 *                                0 = every group).
 *   the threshold                STUDIO_APP_RECONCILE_TOLERANCE_PCT: the share of groups (and of the
 *                                rows) that may differ before the difference counts (default 0: any).
 *   the policy of the app        the same as the check before publication (./policy.mts):
 *       block   a difference above the threshold holds the swap: the live table stays and the
 *               candidate waits for its owner, exactly as the rows of a failing "block" check do
 *       warn    the same hold, a single OK of the owner lets the new rows through (approveHeld)
 *       off     the swap goes on, and the run says what differed (counts)
 *   the owner's own change       a refresh with the trigger `published` (the owner saw the summary of
 *                                publishCounts and confirmed it) is not held: it starts the new baseline.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { registerBeforeSwap } from '../warehouse/shadowSwap.mts';
import { RECIPE_SHIFT_LEAD } from '../warehouse/runProblem.mts';
import type { Run, SwapCandidate, SwapVerdict } from '../warehouse/shadowSwap.mts';
import type { Policy } from './policy.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const COMMENT_PREFIX = 'bf-recipe:';

/** STUDIO_APP_RECONCILE_GROUPS: groups read per table in the comparison (default 100000, 0 = every group). */
export function reconcileGroups(): number {
    return envInt('STUDIO_APP_RECONCILE_GROUPS', 100000, { min: 0 });
}

/** STUDIO_APP_RECONCILE_TOLERANCE_PCT: the percentage of groups (and of rows) that may differ (default 0: any difference counts). */
export function reconcileTolerancePct(): number {
    return envInt('STUDIO_APP_RECONCILE_TOLERANCE_PCT', 0, { min: 0 });
}

/** The hash of what builds a table: its recipe and the keys and types of its fields. */
export function recipeHashOf(def: Obj): string {
    const fields = (Array.isArray(def.fields) ? def.fields.filter(isObject) : []).map((f) => [String(f.key), String(f.type)]);
    return createHash('sha256').update(canonicalJson({ recipe: def.recipe ?? null, fields })).digest('hex').slice(0, 32);
}

/** The hash of a table's columns alone: the keys and types of its fields, in key order. */
export function fieldsHashOf(def: Obj): string {
    const fields = (Array.isArray(def.fields) ? def.fields.filter(isObject) : []).map((f) => `${String(f.key)}:${String(f.type)}`).sort();
    return createHash('sha256').update(canonicalJson(fields)).digest('hex').slice(0, 32);
}

/** The hashes a table's comment carries, or null for a table without them. */
export function hashesOfComment(comment: string | null): { recipe: string; fields: string | null } | null {
    if (!comment?.startsWith(COMMENT_PREFIX)) return null;
    const [recipe, fields] = comment.slice(COMMENT_PREFIX.length).split(':');
    return recipe ? { recipe, fields: fields || null } : null;
}

export type Reconciled = { rowsLive: number; rowsNext: number; groups: number; shifted: number; grouped: boolean };

/** The column the groups are made by, and the number fields summed. */
export function reconcileColumns(def: Obj): { group: string | null; sums: string[] } {
    const fields = (Array.isArray(def.fields) ? def.fields.filter(isObject) : []);
    const type = (key: string): string => String(fields.find((f) => f.key === key)?.type ?? '');
    const keyed = Array.isArray(def.keys) && Array.isArray(def.keys[0]) ? String(def.keys[0][0]) : null;
    const group = keyed && type(keyed) !== 'number' ? keyed : (fields.find((f) => ['text', 'select'].includes(String(f.type)))?.key as string | undefined) ?? null;
    return { group, sums: fields.filter((f) => f.type === 'number' && f.key !== group).map((f) => String(f.key)).slice(0, 3) };
}

type Row = { g: string; n: number; sums: number[] };

/** What rows are read from: a table by its name, or a statement (a draft recipe) with its parameters. */
type RowsFrom = { sql: string; params: unknown[] };
const tableFrom = (table: string): RowsFrom => ({ sql: qi(table), params: [] });
const statementFrom = (sql: string, params: unknown[]): RowsFrom => ({ sql: `(${sql}) AS "_draft"`, params });

async function readGroups(run: Run, from: RowsFrom, group: string, sums: string[]): Promise<Map<string, Row>> {
    const cap = reconcileGroups();
    const cols = sums.map((s, i) => `COALESCE(SUM(${qi(s)}), 0) AS "s${i}"`);
    const { rows } = await run(`SELECT CAST(${qi(group)} AS text) AS g, count(*) AS n${cols.length ? `, ${cols.join(', ')}` : ''} FROM ${from.sql} GROUP BY 1 ORDER BY 1${cap > 0 ? ` LIMIT ${cap}` : ''}`, from.params);
    return new Map(rows.map((r) => [String(r.g ?? ''), { g: String(r.g ?? ''), n: Number(r.n), sums: sums.map((_s, i) => Number(r[`s${i}`])) }]));
}

const countFrom = async (run: Run, from: RowsFrom): Promise<number> => Number((await run(`SELECT count(*) AS n FROM ${from.sql}`, from.params)).rows[0]?.n ?? 0);
const count = (run: Run, table: string): Promise<number> => countFrom(run, tableFrom(table));
const close = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Lay the candidate next to the live table and count what differs (reads only; nothing is left behind). */
export async function compareTables(run: Run, live: string, next: string, def: Obj): Promise<Reconciled> {
    const [rowsLive, rowsNext] = [await count(run, live), await count(run, next)];
    const { group, sums } = reconcileColumns(def);
    if (!group) return { rowsLive, rowsNext, groups: 0, shifted: rowsLive === rowsNext ? 0 : 1, grouped: false };
    const [a, b] = [await readGroups(run, tableFrom(live), group, sums), await readGroups(run, tableFrom(next), group, sums)];
    let shifted = 0;
    for (const k of new Set([...a.keys(), ...b.keys()])) {
        const [x, y] = [a.get(k), b.get(k)];
        if (!x || !y || x.n !== y.n || x.sums.some((s, i) => !close(s, y.sums[i]))) shifted += 1;
    }
    return { rowsLive, rowsNext, groups: new Set([...a.keys(), ...b.keys()]).size, shifted, grouped: true };
}

/** Whether the difference is above the threshold. */
export function aboveThreshold(r: Reconciled, pct = reconcileTolerancePct()): boolean {
    if (!r.grouped) return r.shifted > 0;
    return r.shifted > 0 && (r.shifted / Math.max(1, r.groups)) * 100 > pct;
}

/** The sentence of counts: what a run, a held run and the log say (runProblem.mts reads the counts back for the screen). */
export function reconcileText(r: Reconciled): string {
    const rows = `${RECIPE_SHIFT_LEAD}${r.rowsNext} rows where the live table has ${r.rowsLive}`;
    return r.grouped ? `${rows}, and ${r.shifted} of ${r.groups} groups differ in their row count or their sums.` : `${rows}.`;
}

type PolicyDeps = { policyOf(app: { id: string; organizationId?: string | null }): Promise<Policy> };

/** The policy of the check before publication for this app (the strictest of the default, the organisation's minimum and its own). */
export async function appPolicy(app: { id: string; organizationId?: string | null }): Promise<Policy> {
    const { effectivePolicy, readOrgMinimum } = nodeRequire('./policy.mts') as typeof import('./policy.mts');
    const { goLiveReportStore } = nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts');
    const state = await goLiveReportStore().appState(app.id);
    return effectivePolicy({ shared: !!app.organizationId, managed: false }, await readOrgMinimum(app.organizationId ?? null), state?.policy).policy;
}

const commentOf = async (run: Run, table: string): Promise<string | null> => {
    const { rows } = await run(`SELECT obj_description(to_regclass(?)::oid, 'pg_class') AS c`, [qi(table)]);
    return typeof rows[0]?.c === 'string' ? rows[0].c : null;
};

/** The hook: compare a candidate built from another recipe than the live table's, then put its hash on it. */
export async function reconcileBeforeSwap(c: SwapCandidate, deps: PolicyDeps = { policyOf: appPolicy }): Promise<SwapVerdict> {
    if (!c.def || !isObject(c.def.recipe)) return { hold: false };
    const hash = recipeHashOf(c.def);
    const fields = fieldsHashOf(c.def);
    const was = hashesOfComment(await commentOf(c.run, c.table['key']));
    // The comment is two hashes: hex only, so it goes into the statement as text.
    await c.run(`COMMENT ON TABLE ${qi(c.nextTable)} IS '${COMMENT_PREFIX}${hash}:${fields}'`);
    if (was === null || was.recipe === hash) return { hold: false };
    // The owner's own change, published after the summary of what it changes: confirmed, never held for that owner.
    if (c.trigger === PUBLISHED_TRIGGER) return { hold: false };
    // Other columns are a new design of the table (or a table from before the fields hash): a new baseline.
    if (was.fields !== fields) return { hold: false };
    const result = await compareTables(c.run, c.table['key'], c.nextTable, c.def);
    if (!aboveThreshold(result)) return { hold: false };
    const policy = await deps.policyOf(c.app ?? { id: c.appId });
    const text = reconcileText(result);
    if (policy === 'off') return { hold: false, note: text };
    return { hold: true, keep: true, reason: policy === 'block' ? `${text} The table keeps its previous rows.` : `${text} One OK of the owner lets the new rows through.` };
}

// ── The summary before "Publish changes" ─────────────────────────────────────

/** The trigger of the refresh a published recipe starts: the owner saw the summary and confirmed it. */
export const PUBLISHED_TRIGGER = 'published';

/** What publishing a draft recipe changes, in rows: changed, new and gone, next to the rows before and after. */
export type PublishCounts = { rowsLive: number; rowsNext: number; changed: number; added: number; removed: number; byGroup: boolean };

/**
 * Changed, new and gone rows between the groups of the live table (`a`) and of the draft (`b`): a group
 * only in the draft is new, one only in the live table is gone, a group in both adds or loses the
 * difference in its rows, and its other rows changed when a sum differs. With a key per row these are
 * rows exactly; with a coarser group they are the rows of the groups that moved.
 */
export function publishCountsOf(a: Map<string, Row>, b: Map<string, Row>): Pick<PublishCounts, 'changed' | 'added' | 'removed'> {
    let changed = 0; let added = 0; let removed = 0;
    for (const k of new Set([...a.keys(), ...b.keys()])) {
        const [x, y] = [a.get(k), b.get(k)];
        if (!x || !y) { if (y) added += y.n; if (x) removed += x.n; continue; }
        if (y.n > x.n) added += y.n - x.n; else removed += x.n - y.n;
        if (x.sums.some((s, i) => !close(s, y.sums[i]))) changed += Math.min(x.n, y.n);
    }
    return { changed, added, removed };
}

const fieldKeysOf = (def: Obj): Set<string> => new Set((Array.isArray(def.fields) ? def.fields.filter(isObject) : []).map((f) => String(f.key)));

/**
 * The counts of publishing a draft: the draft's statement (a compiled recipe) laid next to the live
 * table `live` (null: never filled, every row is new). Grouped as the comparison before the swap
 * groups, on the columns the live table (`liveDef`) and the draft (`draftDef`) both have. Reads only;
 * counts only, never a value.
 */
export async function publishCounts(run: Run, live: string | null, draft: { sql: string; params: unknown[] }, defs: { liveDef: Obj; draftDef: Obj }): Promise<PublishCounts> {
    const next = statementFrom(draft.sql, draft.params);
    const rowsNext = await countFrom(run, next);
    if (live === null) return { rowsLive: 0, rowsNext, changed: 0, added: rowsNext, removed: 0, byGroup: false };
    const rowsLive = await count(run, live);
    const both = fieldKeysOf(defs.liveDef);
    const { group, sums } = reconcileColumns(defs.draftDef);
    if (!group || !both.has(group)) return { rowsLive, rowsNext, changed: 0, added: Math.max(0, rowsNext - rowsLive), removed: Math.max(0, rowsLive - rowsNext), byGroup: false };
    const kept = sums.filter((s) => both.has(s));
    const [a, b] = [await readGroups(run, tableFrom(live), group, kept), await readGroups(run, next, group, kept)];
    return { rowsLive, rowsNext, ...publishCountsOf(a, b), byGroup: true };
}

registerBeforeSwap({ name: 'recipe_reconcile', owner: 'goLive/recipeReconcile.mts', check: (c) => reconcileBeforeSwap(c) });
