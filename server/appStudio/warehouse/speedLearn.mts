/**
 * Learned indexes: the product looks at the slow questions of the question log (questionLog.mts) and
 * decides, per shape of a model table, whether an index would help. Small fixes are made without
 * asking: such an index is recorded as learned and built by the next refresh with the table's other
 * indexes (refreshRun.mts). A larger change becomes a proposal in the Speed panel. Every decision,
 * "left alone, because …" too, is recorded (stores/studioAppData/questionLog.mts) so the panel can
 * show it. Learned indexes stay outside the data model a person exports; pinning one writes it in
 * (speedChange.mts).
 *
 * THE RULES (decideShape), in order; the first that applies decides:
 *   rare          fewer than STUDIO_SPEED_LEARN_MIN_MISSES questions of the shape missed the target
 *   small_table   the table has fewer than STUDIO_SPEED_LEARN_MIN_ROWS rows: reading it whole is faster
 *   reads_most    the question has no condition an index serves (equality, a range, empty or not,
 *                 a sort of a list), or what it keeps is more than a tenth of the rows
 *   no_statistics the database has no statistics for its columns yet (the next refresh gathers them)
 *   few_values    the only column would be one with fewer than STUDIO_SPEED_LEARN_MIN_DISTINCT values
 *   covered       an index of the table already starts with these columns
 *   over_limit    the table has STUDIO_SPEED_LEARN_MAX_PER_TABLE learned indexes: a proposal
 *   large_table   the table has more than STUDIO_SPEED_LEARN_AUTO_MAX_ROWS rows, so the index adds
 *                 noticeably to every refresh: a proposal
 *   slow_frequent otherwise: the index is learned
 * The columns: conditions on equality and the links followed first, the most selective first; then
 * at most one range (or, for a list, its sort column); three at most. A condition "is empty" or
 * "is not empty" makes the index partial: it holds those rows only.
 *
 * A SUMMARY. A measure question an index does not help (`reads_most`, `few_values`) on a large table
 * may get a summary table as a proposal instead (speedSummary.mts decides, with its estimated costs);
 * the person applies it in the Speed panel (speedChange.mts). Its decision has no index: the summary
 * it means is in its detail.
 *
 * AFTER THE BUILD. Once a refresh built a learned index, the shape's times start again; when it has
 * three, the index stays only when the typical time is at least twice as fast (`no_gain` otherwise,
 * and the next refresh leaves it out). A learned index whose question was not asked for
 * STUDIO_SPEED_LEARN_UNUSED_DAYS goes the same way. A decision a person made (removed, dismissed,
 * pinned) and `no_gain` are never decided again.
 *
 * THE JOB. start() runs learnOnce every STUDIO_SPEED_LEARN_INTERVAL_MINUTES (default 60, 0 = off),
 * and prunes the log past STUDIO_QUESTION_LOG_RETENTION_DAYS (default 90, 0 = keep). It reads the
 * catalogue and statistics of an app's schema, never a row. Idempotent: two replicas that run it
 * record the same decisions.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { DecisionRow, IndexDef, QuestionLogStore, ShapeRow } from '../../stores/studioAppData/questionLog.mts';
import { modelIndexes } from './modelIndexes.mts';
import type { QuestionShape } from './questionShape.mts';
import { decideSummary, summaryLimits, summaryMayHelp, type SummaryLimits } from './speedSummary.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const DAY_MS = 24 * 60 * 60 * 1000;

export type LearnLimits = {
    minMisses: number; minRows: number; minDistinct: number; maxPerTable: number; autoMaxRows: number; unusedDays: number;
    /** When a summary table is proposed (speedSummary.mts); absent: from the environment. */
    summary?: SummaryLimits;
};

export function learnLimits(): LearnLimits {
    const unlimited = (n: number): number => (n === 0 ? Infinity : n);
    return {
        minMisses: Math.max(1, envInt('STUDIO_SPEED_LEARN_MIN_MISSES', 3, { min: 1 })),
        minRows: envInt('STUDIO_SPEED_LEARN_MIN_ROWS', 50_000, { min: 0 }),
        minDistinct: envInt('STUDIO_SPEED_LEARN_MIN_DISTINCT', 20, { min: 0 }),
        maxPerTable: unlimited(envInt('STUDIO_SPEED_LEARN_MAX_PER_TABLE', 5, { min: 0 })),
        autoMaxRows: unlimited(envInt('STUDIO_SPEED_LEARN_AUTO_MAX_ROWS', 10_000_000, { min: 0 })),
        unusedDays: envInt('STUDIO_SPEED_LEARN_UNUSED_DAYS', 30, { min: 0 }),
        summary: summaryLimits(),
    };
}

/** What a share of the rows a range keeps, unknown its values: a guess, as the planner makes one. */
const RANGE_SHARE = 0.25;
/** A question that keeps more than this share of the rows is not helped by an index. */
const MAX_SHARE = 0.1;
const MAX_COLUMNS = 3;

/**
 * The name of a learned index: by its columns and condition, so two shapes that want the same index share it.
 * The condition goes in as a fixed pair: a stored condition comes back from JSONB with its keys reordered.
 */
export function learnedIndexName(tableId: string, ix: IndexDef): string {
    const where = ix.where ? [ix.where.col, ix.where.op] : null;
    const h = createHash('sha256').update(JSON.stringify([ix.columns, where])).digest('hex').slice(0, 10);
    return `ixl_${tableId}_${h}`;
}

/** The condition of a partial index, from its closed vocabulary (no value: empty or not). */
export function partialSql(where: IndexDef['where']): string | null {
    if (!where || !where.col) return null;
    return `${qi(where.col)} IS ${where.op === 'null' ? '' : 'NOT '}NULL`;
}

/** Column statistics of a table: distinct values (absolute), the share of empty values, and for a date column the lowest and highest value when the histogram says. */
export type ColumnStats = Map<string, { distinct: number; nullShare: number; low?: string | null; high?: string | null }>;

export type ShapeInput = {
    shape: ShapeRow; tableRows: number | null; stats: ColumnStats;
    /** The columns (and condition) of every index the table has or will have: modelIndexes and the learned ones. */
    existing: IndexDef[]; learnedOnTable: number; limits: LearnLimits;
};
export type Verdict = { decision: 'learned' | 'proposed' | 'left'; reason: string; index: IndexDef | null; detail: Obj };

type Filter = QuestionShape['filters'][number];

const shapeOf = (row: ShapeRow): QuestionShape => row.shape as unknown as QuestionShape;
const left = (reason: string, detail: Obj = {}, index: IndexDef | null = null): Verdict => ({ decision: 'left', reason, index, detail });

/** The equality columns (with the links), most selective first; columns without statistics last. */
function equalityColumns(s: QuestionShape, stats: ColumnStats): string[] {
    const cols = [...new Set([...s.filters.filter((f) => f.op === 'eq').map((f) => f.col), ...s.join])];
    return cols.sort((a, b) => (stats.get(b)?.distinct ?? -1) - (stats.get(a)?.distinct ?? -1));
}

/** The candidate index of a shape, or null when no condition of it is one an index serves. */
export function candidateOf(s: QuestionShape, stats: ColumnStats): IndexDef | null {
    const eq = equalityColumns(s, stats);
    const range = s.filters.find((f) => f.op === 'range')?.col ?? (s.kind === 'list' ? s.sort[0] : undefined);
    const nullish = s.filters.find((f): f is Filter & { op: 'null' | 'notnull' } => f.op === 'null' || f.op === 'notnull');
    const columns = [...eq];
    if (range && !columns.includes(range)) columns.push(range);
    if (!columns.length && !nullish) return null;
    // A partial index still needs a column to hold: the condition's own column, when there is no other.
    const held = columns.length ? columns.slice(0, MAX_COLUMNS) : [nullish!.col];
    return nullish ? { columns: held, where: { col: nullish.col, op: nullish.op } } : { columns: held };
}

/** The share of the rows the candidate keeps, or null when a column has no statistics. */
function shareOf(s: QuestionShape, ix: IndexDef, stats: ColumnStats): number | null {
    let share = 1;
    for (const col of equalityColumns(s, stats).filter((c) => ix.columns.includes(c))) {
        const st = stats.get(col);
        if (!st || !(st.distinct > 0)) return null;
        share *= 1 / st.distinct;
    }
    if (ix.where) {
        const st = stats.get(ix.where.col);
        if (!st) return null;
        share *= ix.where.op === 'null' ? st.nullShare : 1 - st.nullShare;
    }
    if (s.filters.some((f) => f.op === 'range' && ix.columns.includes(f.col))) share *= RANGE_SHARE;
    return share;
}

/** Whether an index the table has starts with these columns (and has the same condition). */
function isCovered(ix: IndexDef, existing: IndexDef[]): boolean {
    const where = JSON.stringify(ix.where ?? null);
    return existing.some((e) => JSON.stringify(e.where ?? null) === where && ix.columns.every((c, i) => e.columns[i] === c));
}

/** The rules of the header, for one slow shape. */
export function decideShape(input: ShapeInput): Verdict {
    const { shape, tableRows, stats, limits } = input;
    const s = shapeOf(shape);
    const asked = { asked: shape.asked, slow: shape.slow, p50Ms: shape.p50Ms };
    if (shape.slow < limits.minMisses) return left('rare', asked);
    if (tableRows !== null && tableRows < limits.minRows) return left('small_table', { rows: tableRows });
    const ix = candidateOf(s, stats);
    if (!ix) return left('reads_most', { rows: tableRows });
    const share = shareOf(s, ix, stats);
    if (share === null) return left('no_statistics', {}, ix);
    const only = ix.columns.length === 1 && !ix.where ? stats.get(ix.columns[0]) : undefined;
    if (only && only.distinct < limits.minDistinct) return left('few_values', { column: ix.columns[0], distinct: Math.round(only.distinct) }, ix);
    if (share > MAX_SHARE) return left('reads_most', { rows: tableRows, share: Math.round(share * 100) / 100 }, ix);
    if (isCovered(ix, input.existing)) return left('covered', {}, ix);
    if (input.learnedOnTable >= limits.maxPerTable) return { decision: 'proposed', reason: 'over_limit', index: ix, detail: { ...asked, limit: limits.maxPerTable } };
    if (tableRows !== null && tableRows > limits.autoMaxRows) return { decision: 'proposed', reason: 'large_table', index: ix, detail: { ...asked, rows: tableRows } };
    return { decision: 'learned', reason: 'slow_frequent', index: ix, detail: asked };
}

/** A decision the product never takes again: what a person decided, and an index that did not help. */
export function isSticky(d: DecisionRow): boolean {
    return d.decision === 'removed' || d.decision === 'dismissed' || d.decision === 'pinned' || (d.decision === 'left' && d.reason === 'no_gain');
}

// ── The job ─────────────────────────────────────────────────────────────────

export type LearnApp = { id: string; userId: string; organizationId?: string | null };
export interface LearnDeps {
    store: QuestionLogStore;
    getApp(appId: string): Promise<LearnApp | null>;
    getModel(app: LearnApp): Promise<Obj | null>;
    rowCounts(app: LearnApp): Promise<Record<string, number>>;
    /** A read-only statement in the app's schema (its catalogue and statistics only). */
    read(app: LearnApp, sql: string, params: unknown[]): Promise<Obj[]>;
    now?(): number;
}

// The bounds of a histogram are values of the column: read only for a date or time column, the one kind a summary's periods are counted from (speedSummary.mts).
const STATS_SQL = 'SELECT s.attname, s.n_distinct, s.null_frac,'
    + ' CASE WHEN a.atttypid IN (CAST(\'date\' AS regtype), CAST(\'timestamp\' AS regtype), CAST(\'timestamptz\' AS regtype)) THEN CAST(s.histogram_bounds AS text) END AS bounds'
    + ' FROM pg_catalog.pg_stats s LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = to_regclass(quote_ident(s.tablename)) AND a.attname = s.attname'
    + ' WHERE s.schemaname = current_schema() AND s.tablename = ?';
const BUILT_SQL = 'SELECT c.relname AS name FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass(?)';

/** The first and last value of a histogram as text (`{a,b,…}`, a value with a space in quotes). */
function boundsOf(text: unknown): { low?: string; high?: string } {
    if (typeof text !== 'string' || text.length < 3 || text[0] !== '{' || text[text.length - 1] !== '}') return {};
    const parts = text.slice(1, -1).split(',');
    const unquote = (v: string): string => (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"' ? v.slice(1, -1) : v);
    return { low: unquote(parts[0]), high: unquote(parts[parts.length - 1]) };
}

/** The statistics of a table's columns (pg_stats: a negative n_distinct is a share of the rows). */
export async function columnStats(deps: LearnDeps, app: LearnApp, tableKey: string, rows: number | null): Promise<ColumnStats> {
    return columnStatsWith((sql, params) => deps.read(app, sql, params), tableKey, rows);
}

/** columnStats over any read-only statement of the app's schema. */
export async function columnStatsWith(read: (sql: string, params: unknown[]) => Promise<Obj[]>, tableKey: string, rows: number | null): Promise<ColumnStats> {
    const out: ColumnStats = new Map();
    for (const r of await read(STATS_SQL, [tableKey]).catch(() => [] as Obj[])) {
        const n = Number(r.n_distinct);
        const distinct = n < 0 ? -n * (rows ?? 0) : n;
        out.set(String(r.attname), { distinct, nullShare: Number(r.null_frac) || 0, ...boundsOf(r.bounds) });
    }
    return out;
}

/** The names of the indexes the live table holds now. */
async function builtNames(deps: LearnDeps, app: LearnApp, tableKey: string): Promise<Set<string>> {
    const rows = await deps.read(app, BUILT_SQL, [qi(tableKey)]).catch(() => [] as Obj[]);
    return new Set(rows.map((r) => String(r.name)));
}

const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const groupBy = <T,>(xs: T[], key: (x: T) => string): Map<string, T[]> => {
    const out = new Map<string, T[]>();
    for (const x of xs) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
    return out;
};

/** Whether two index definitions are one index (a stored one has its condition's keys reordered). */
const sameIndex = (a: IndexDef | null, b: IndexDef | null): boolean => (a && b ? learnedIndexName('', a) === learnedIndexName('', b) : a === b);

type TableCtx = { deps: LearnDeps; app: LearnApp; t: Obj; rows: number | null; decisions: DecisionRow[]; model: Obj };

/** The index verdict of a shape, or, where an index does not help, the summary verdict when there is one. */
function verdictOf(input: ShapeInput, c: TableCtx, proposedSummaries: Array<Obj | null>): Verdict {
    const ix = decideShape(input);
    if (ix.decision !== 'left' || !summaryMayHelp(ix.reason)) return ix;
    const limits = input.limits.summary ?? summaryLimits();
    const sum = decideSummary({ shape: input.shape, rows: input.tableRows, stats: input.stats, model: c.model, table: c.t, proposed: proposedSummaries, limits });
    return sum ? { ...sum, index: null } : ix;
}

/** Decide every slow shape of one model table (see the header). Answers how many decisions changed. */
async function learnTable(c: TableCtx, shapes: ShapeRow[], limits: LearnLimits): Promise<number> {
    const { deps, app, t, rows, decisions } = c;
    const stats = await columnStats(deps, app, String(t.key), rows);
    const byShape = new Map(decisions.map((d) => [d.shapeHash, d]));
    const learned = decisions.filter((d) => d.decision === 'learned' && d.index);
    const proposedSummaries = decisions.filter((d) => d.decision === 'proposed' && d.detail).map((d) => d.detail);
    const existing: IndexDef[] = [...modelIndexes(t).map((ix) => ({ columns: ix.columns })), ...learned.map((d) => d.index as IndexDef)];
    let learnedOnTable = learned.length;
    let changed = 0;
    for (const shape of shapes) {
        const was = byShape.get(shape.shapeHash);
        if (was && (isSticky(was) || was.decision === 'learned' || was.decision === 'proposed')) continue;
        const v = verdictOf({ shape, tableRows: rows, stats, existing, learnedOnTable, limits }, c, proposedSummaries);
        if (v.decision === 'proposed' && v.reason === 'summary') proposedSummaries.push(v.detail);
        if (was && was.decision === v.decision && was.reason === v.reason && sameIndex(was.index, v.index)) continue;
        await deps.store.putDecision({
            appId: app.id, orgId: app.organizationId ?? null, tableId: String(t.id), shapeHash: shape.shapeHash,
            decision: v.decision, reason: v.reason, detail: v.detail, index: v.index, decidedBy: 'product', p50Before: shape.p50Ms,
        });
        if (v.decision === 'learned' && v.index) { learnedOnTable++; existing.push(v.index); }
        changed++;
    }
    return changed;
}

/** One learned index after its build: kept, or `no_gain`, or gone when its question is no longer asked. */
async function checkLearned(c: TableCtx & { d: DecisionRow; shape: ShapeRow | undefined; built: Set<string> }, limits: LearnLimits): Promise<void> {
    const { deps, app, d, shape } = c;
    const now = (deps.now ?? Date.now)();
    const lastSeen = shape?.lastSeen ? Date.parse(shape.lastSeen) : 0;
    if (!shape || (limits.unusedDays > 0 && now - lastSeen > limits.unusedDays * DAY_MS)) {
        await deps.store.dropDecision(app.id, d.tableId, d.shapeHash);
        return;
    }
    const name = learnedIndexName(d.tableId, d.index as IndexDef);
    if (!d.builtAt) {
        if (!c.built.has(name)) return;
        await deps.store.resetDurations(app.id, d.shapeHash);
        await deps.store.putDecision({ ...d, builtAt: new Date(now).toISOString() });
        return;
    }
    if (d.p50After !== null || shape.timed < 3 || shape.p50Ms === null) return;
    const gained = d.p50Before === null || shape.p50Ms * 2 <= d.p50Before;
    await deps.store.putDecision(gained ? { ...d, p50After: shape.p50Ms } : { ...d, decision: 'left', reason: 'no_gain', p50After: shape.p50Ms });
}

type AppWork = { slow: ShapeRow[]; learned: DecisionRow[] };

async function learnApp(deps: LearnDeps, appId: string, work: AppWork, limits: LearnLimits): Promise<number> {
    const app = await deps.getApp(appId);
    const model = app ? await deps.getModel(app) : null;
    if (!app || !model) return 0;
    const counts = await deps.rowCounts(app);
    const decisions = await deps.store.decisionsOf(appId);
    const shapes = new Map((await deps.store.shapesOf(appId)).map((s) => [s.shapeHash, s]));
    let changed = 0;
    for (const t of tablesOf(model).filter(isModelTable)) {
        const key = String(t.key);
        const c: TableCtx = { deps, app, t, rows: Object.hasOwn(counts, key) ? counts[key] : null, decisions: decisions.filter((d) => d.tableId === t.id), model };
        const built = await builtNames(deps, app, key);
        for (const d of work.learned.filter((x) => x.tableId === t.id && x.index)) await checkLearned({ ...c, d, shape: shapes.get(d.shapeHash), built }, limits);
        const slow = work.slow.filter((s) => s.tableId === t.id);
        if (slow.length) changed += await learnTable(c, slow, limits);
    }
    return changed;
}

/** One pass over every app with slow questions or learned indexes; answers how many decisions changed. */
export async function learnOnce(deps: LearnDeps, limits: LearnLimits = learnLimits()): Promise<number> {
    const max = envInt('STUDIO_SPEED_LEARN_MAX_SHAPES', 5000, { min: 1 });
    const slow = groupBy(await deps.store.slowShapes(1, max), (s) => s.appId);
    const learned = groupBy(await deps.store.decisionsByKind('learned', max), (d) => d.appId);
    let changed = 0;
    for (const appId of new Set([...slow.keys(), ...learned.keys()])) {
        changed += await learnApp(deps, appId, { slow: slow.get(appId) ?? [], learned: learned.get(appId) ?? [] }, limits);
    }
    return changed;
}

/** The learned indexes a refresh builds on a model table: name, columns and condition. */
export async function learnedIndexesOf(appId: string, tableId: string, store: Pick<QuestionLogStore, 'decisionsOf'>): Promise<Array<{ name: string; columns: string[]; where: string | null }>> {
    const decisions = await store.decisionsOf(appId, tableId);
    const out = new Map<string, { name: string; columns: string[]; where: string | null }>();
    for (const d of decisions) {
        if (d.decision !== 'learned' || !d.index || !d.index.columns.length) continue;
        const name = learnedIndexName(tableId, d.index);
        out.set(name, { name, columns: d.index.columns, where: partialSql(d.index.where) });
    }
    return [...out.values()];
}

function realLearnDeps(): LearnDeps {
    const dataStore = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null>;
        getRowCounts: (a: string, o: string) => Promise<Record<string, number>>;
    };
    return {
        store: (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore(),
        getApp: async (appId) => {
            const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<LearnApp | null> }).getStudioApp(appId);
            return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null } : null;
        },
        getModel: async (app) => (await dataStore().getDataModel(app.id, app.userId))?.model ?? null,
        rowCounts: (app) => dataStore().getRowCounts(app.id, app.userId),
        read: async (app, sql, params) => (await (nodeRequire('../../stores/studioAppDbStore') as { query: (o: string, a: string, s: string, p: unknown[], opts: { kind: string }) => Promise<{ rows: Obj[] }> }).query(app.userId, app.id, sql, params, { kind: 'preview' })).rows,
    };
}

/** The pass and the log's retention (see the header). Started by boot/startupJobs.js; requiring this module starts nothing. */
export function start(): void {
    const minutes = envInt('STUDIO_SPEED_LEARN_INTERVAL_MINUTES', 60, { min: 0 });
    if (minutes === 0) return;
    const log = () => nodeRequire('../../telemetry/log.js') as { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
    const run = async (): Promise<void> => {
        try {
            const deps = realLearnDeps();
            const n = await learnOnce(deps);
            const days = envInt('STUDIO_QUESTION_LOG_RETENTION_DAYS', 90, { min: 0 });
            const pruned = days > 0 ? await deps.store.pruneBefore(new Date(Date.now() - days * DAY_MS)) : 0;
            if (n || pruned) log().info(`[SpeedLearn] ${n} decision${n === 1 ? '' : 's'}, ${pruned} old question shape${pruned === 1 ? '' : 's'} pruned`);
        } catch (err) {
            log().warn('[SpeedLearn] pass failed:', (err as Error).message);
        }
    };
    setTimeout(run, 180_000).unref();
    setInterval(run, minutes * 60_000).unref();
}
