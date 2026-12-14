/**
 * The Activity list of an app's Data area (routes/studioWarehouse.mts GET …/warehouse/activity): one
 * list of the runs and of what waits, read from what exists, no table of its own.
 *
 *   items     the loads and refreshes of the run log (stores/studioAppData/dataJobQueue.mts), newest
 *             first, a page at a time (`before`: the id of the last run of the page before, `next` the
 *             cursor of the page after). Each with its table and source by name, its outcome (done,
 *             warned, held, failed, cancelled, queued, running), its counts (rows read, new, changed,
 *             gone, set aside in quarantine), its problem (runProblem.mts) and the short sentence that
 *             leads it (activityWords.mts). Filters: one table or source (a raw table brings its source
 *             along, a source its raw table), one kind (load, refresh, or held refreshes), problems only.
 *   waiting   on the first page only: what needs the owner now. Rows a check held back (with the
 *             counts, patterns, examples and what reads the table: activityHeld.mts), values a load set
 *             aside in quarantine per raw table, and each source and model table whose latest run
 *             failed. The same filters apply (problems-only changes nothing: all of it is a problem).
 *
 * The held items carry their detail for at most STUDIO_WH_ACTIVITY_HELD_DETAILS tables (default 20;
 * 0 = every one); the others say only that rows wait. Counts and names only, except example rows of
 * a table with no personal column. The owner's alone, like every warehouse read.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable, loadSources, nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { DataJobQueue, DataRun } from '../../stores/studioAppData/dataJobQueue.mts';
import { heldDetail, quarantineWaits, type HeldDetail, type Pattern, type Examples } from './activityHeld.mts';
import { headlineOf, type Headline } from './activityWords.mts';
import { assertWarehouse, realModelDeps, type ModelApp, type ModelDeps } from './modelTables.mts';
import { nextTables } from './modelCatalogue.mts';
import { withProblem, type RunProblem } from './runProblem.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' && v ? v : dflt);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);

/** Runs a page shows when the request names no limit, and at most. */
export const ACTIVITY_PAGE = 25;
export const ACTIVITY_PAGE_MAX = 100;

/** Held tables whose detail the list reads (STUDIO_WH_ACTIVITY_HELD_DETAILS, default 20; 0: every one). */
export function heldDetailTables(): number {
    return envInt('STUDIO_WH_ACTIVITY_HELD_DETAILS', 20, { min: 0 });
}

export type ActivityKind = 'load' | 'refresh' | 'held';
export type ActivityQuery = { tableId?: string | null; kind?: ActivityKind | null; problems?: boolean; before?: string | null; limit?: number };
export type Outcome = 'done' | 'warned' | 'held' | 'failed' | 'cancelled' | 'queued' | 'running';

export type ActivityItem = {
    id: string;
    kind: 'load' | 'refresh';
    outcome: Outcome;
    /** When it ended (or started, or was queued). */
    at: string | null;
    tableId: string;
    table: string;
    sourceId: string | null;
    source: string | null;
    /** What started it: schedule, manual, upstream, published, approved, erase. */
    trigger: string | null;
    rows: number; inserted: number; updated: number; deleted: number; rejected: number;
    durationMs: number | null;
    /** Held rows of this run still wait for the owner. */
    waiting: boolean;
    problem: RunProblem | null;
    headline: Headline | null;
};

type WaitBase = { tableId: string; table: string; since: string | null };
export type HeldWait = WaitBase & { kind: 'held'; jobId: string; problem: RunProblem | null; detail: HeldDetail | null };
export type QuarantineWaitItem = WaitBase & { kind: 'quarantine'; sourceId: string | null; total: number; patterns: Pattern[]; examples: Examples | null; examplesHidden: boolean };
export type FailedWait = WaitBase & { kind: 'failed'; jobId: string; runKind: 'load' | 'refresh'; sourceId: string | null; source: string | null; problem: RunProblem | null; headline: Headline };
export type WaitingItem = HeldWait | QuarantineWaitItem | FailedWait;

export type ActivityAnswer = { waiting: WaitingItem[] | null; items: ActivityItem[]; next: string | null; lastRunAt: string | null };

export type ActivityDeps = Pick<ModelDeps, 'getModel' | 'read' | 'availability' | 'appEngine' | 'serverEngine'> & { queue: Pick<DataJobQueue, 'listRuns' | 'activityRuns'> };

type Names = { table(id: string): string; source(id: string | null): string | null; sourceOfTable(id: string): string | null };

function namesOf(model: unknown): Names {
    const tables = new Map(tablesOf(model).map((t) => [str(t.id), str(t.name, str(t.key, str(t.id)))]));
    const sources = loadSources(model);
    const sourceNames = new Map(sources.map((c) => [str(c.id), str(c.name, str(c.id))]));
    const byTarget = new Map(sources.map((c) => [str(isObject(c.load) ? c.load.target : ''), str(c.id)]));
    return {
        table: (id) => tables.get(id) ?? id,
        source: (id) => (id ? sourceNames.get(id) ?? id : null),
        sourceOfTable: (id) => byTarget.get(id) ?? null,
    };
}

/** The ids a table filter matches: the table, and its source (a raw table) or the raw table it loads (a source). */
export function filterIds(model: unknown, tableId: string | null | undefined): string[] | null {
    if (!tableId) return null;
    const ids = new Set([tableId]);
    for (const c of loadSources(model)) {
        const target = str(isObject(c.load) ? c.load.target : '');
        if (target === tableId) ids.add(str(c.id));
        if (c.id === tableId && target) ids.add(target);
    }
    return [...ids];
}

export function outcomeOf(run: Pick<DataRun, 'status' | 'errorCode'>): Outcome {
    if (run.status === 'done') return run.errorCode === 'check_warned' ? 'warned' : 'done';
    if (run.status === 'failed') return run.errorCode === 'check_held' ? 'held' : 'failed';
    if (run.status === 'queued' || run.status === 'running' || run.status === 'cancelled') return run.status;
    return 'failed';
}

/** One run as a line of the list (`heldNow`: the jobs whose held rows still wait). */
export function itemOf(run: DataRun, names: Names, heldNow: ReadonlySet<string>): ActivityItem {
    const withP = withProblem(run);
    const kind = run.kind === 'load' ? 'load' : 'refresh';
    const sourceId = run.sourceId ?? (kind === 'load' ? names.sourceOfTable(run.tableId) : null);
    return {
        id: run.jobId, kind, outcome: outcomeOf(run), at: run.endedAt ?? run.startedAt ?? run.queuedAt,
        tableId: run.tableId, table: names.table(run.tableId), sourceId, source: names.source(sourceId), trigger: run.trigger,
        rows: run.rowsIn, inserted: run.inserted, updated: run.updated, deleted: run.deleted, rejected: run.rejected, durationMs: run.durationMs,
        waiting: heldNow.has(run.jobId), problem: withP.problem, headline: withP.problem ? headlineOf(withP.problem.reason) : null,
    };
}


/** The latest run of each table (refresh) or source (load), from the newest runs of each kind. */
function latestBy(runs: readonly DataRun[], keyOf: (r: DataRun) => string | null): Map<string, DataRun> {
    const out = new Map<string, DataRun>();
    for (const r of runs) {
        const k = keyOf(r);
        if (k && !out.has(k)) out.set(k, r);
    }
    return out;
}

type Latest = { refresh: Map<string, DataRun>; load: Map<string, DataRun>; heldNow: Set<string>; lastRunAt: string | null };

async function latestRuns(app: ModelApp, model: unknown, deps: ActivityDeps): Promise<Latest> {
    const [refreshes, loads, next] = await Promise.all([
        deps.queue.listRuns(app.id, { kind: 'refresh', limit: 200 }), deps.queue.listRuns(app.id, { kind: 'load', limit: 200 }), nextTables(app, deps),
    ]);
    const models = new Set(tablesOf(model).filter(isModelTable).map((t) => str(t.id)));
    const refresh = latestBy(refreshes.filter((r) => models.has(r.tableId)), (r) => r.tableId);
    const load = latestBy(loads, (r) => r.sourceId);
    const heldNow = new Set([...refresh.values()].filter((r) => r.errorCode === 'check_held' && next.has(nextTableName(r.tableId))).map((r) => r.jobId));
    const ends = [...refreshes, ...loads].map((r) => r.endedAt).filter((x): x is string => !!x).sort();
    return { refresh, load, heldNow, lastRunAt: ends[ends.length - 1] ?? null };
}

const since = (r: DataRun): string | null => r.endedAt ?? r.startedAt ?? r.queuedAt;
/** Which parts of what waits a kind filter keeps: held rows, failed loads with quarantine, failed refreshes. */
function wants(kind: ActivityKind | null | undefined): { held: boolean; loads: boolean; refreshes: boolean } {
    const k = kind ?? null;
    return { held: k === null || k === 'refresh' || k === 'held', loads: k === null || k === 'load', refreshes: k === null || k === 'refresh' };
}

async function heldWaits(app: ModelApp, model: Obj, latest: Latest, keep: (id: string) => boolean, deps: ActivityDeps): Promise<HeldWait[]> {
    const names = namesOf(model);
    const cap = heldDetailTables();
    const held = [...latest.refresh.values()].filter((r) => latest.heldNow.has(r.jobId) && keep(r.tableId));
    const out: HeldWait[] = [];
    for (const [i, r] of held.entries()) {
        const t = tablesOf(model).find((x) => x.id === r.tableId) as Obj;
        out.push({ kind: 'held', tableId: r.tableId, table: names.table(r.tableId), since: since(r), jobId: r.jobId, problem: withProblem(r).problem, detail: cap > 0 && i >= cap ? null : await heldDetail(app, model, t, deps.read) });
    }
    return out;
}

function failedWaits(model: Obj, latest: Latest, keep: (id: string) => boolean, want: { loads: boolean; refreshes: boolean }): FailedWait[] {
    const names = namesOf(model);
    const failed = (r: DataRun): boolean => r.status === 'failed' && r.errorCode !== 'check_held';
    const of = (r: DataRun, runKind: 'load' | 'refresh'): FailedWait => {
        const problem = withProblem(r).problem;
        const sourceId = runKind === 'load' ? r.sourceId : null;
        return { kind: 'failed', runKind, tableId: r.tableId, table: names.table(r.tableId), sourceId, source: names.source(sourceId), since: since(r), jobId: r.jobId, problem, headline: headlineOf(problem?.reason) };
    };
    const loads = want.loads ? [...latest.load.values()].filter((r) => failed(r) && (keep(r.tableId) || (!!r.sourceId && keep(r.sourceId)))).map((r) => of(r, 'load')) : [];
    const refreshes = want.refreshes ? [...latest.refresh.values()].filter((r) => failed(r) && keep(r.tableId)).map((r) => of(r, 'refresh')) : [];
    return [...loads, ...refreshes];
}

/** What waits for the owner now (the header), newest first. */
async function waitingOf(app: ModelApp, model: Obj, latest: Latest, q: ActivityQuery, deps: ActivityDeps): Promise<WaitingItem[]> {
    const ids = filterIds(model, q.tableId);
    const keep = (id: string): boolean => !ids || ids.includes(id);
    const names = namesOf(model);
    const want = wants(q.kind);
    const held = want.held ? await heldWaits(app, model, latest, keep, deps) : [];
    const raws = want.loads ? tablesOf(model).filter(isRawTable).map((t) => str(t.id)).filter(keep) : [];
    const quarantine = (await quarantineWaits(app, model, raws, deps.read).catch(() => [])).map((w): QuarantineWaitItem => ({
        kind: 'quarantine', tableId: w.tableId, table: names.table(w.tableId), sourceId: names.sourceOfTable(w.tableId), since: w.since,
        total: w.total, patterns: w.patterns, examples: w.examples, examplesHidden: w.examplesHidden,
    }));
    const all: WaitingItem[] = [...held, ...failedWaits(model, latest, keep, want), ...quarantine];
    return all.sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')));
}

/** The Activity list of an app (the header). */
/** The real reads: the model tables' deps over the whole queue. */
export function realActivityDeps(): ActivityDeps {
    const { dataJobQueue } = nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts');
    return { ...realModelDeps(), queue: dataJobQueue() };
}

export async function activityView(app: ModelApp, q: ActivityQuery = {}, deps: ActivityDeps = realActivityDeps()): Promise<ActivityAnswer> {
    await assertWarehouse(app, deps as ModelDeps);
    const model = (await deps.getModel(app)) ?? {};
    const limit = Math.max(1, Math.min(ACTIVITY_PAGE_MAX, Math.trunc(q.limit ?? ACTIVITY_PAGE)));
    const [runs, latest] = await Promise.all([
        deps.queue.activityRuns(app.id, { tableIds: filterIds(model, q.tableId), kind: q.kind ?? null, problems: q.problems === true, beforeId: q.before ?? null, limit }),
        latestRuns(app, model, deps),
    ]);
    const page = runs.slice(0, limit);
    const names = namesOf(model);
    return {
        waiting: q.before ? null : await waitingOf(app, model, latest, q, deps),
        items: page.map((r) => itemOf(r, names, latest.heldNow)),
        next: runs.length > limit ? page[page.length - 1].jobId : null,
        lastRunAt: latest.lastRunAt,
    };
}
