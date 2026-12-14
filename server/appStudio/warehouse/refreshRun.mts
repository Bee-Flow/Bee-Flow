/**
 * A refresh: a model table rebuilt from its recipe next to the live one and swapped in
 * (shadowSwap.mts), so a reader never sees a half-filled table. The data job kind `refresh`
 * (write lane, registered at the end); a refresh runs as the app's owner, like a load.
 *
 *   1. the plan of the recipe (queryCompilerRecipe.mts); a recipe that is wrong ends the run
 *   2. the next table, filled as the app's owner (refreshFill.mts: the guards of the steps, the rows
 *      in slices where the recipe allows, the indexes, the checks); a declared key that repeats fails
 *      here, and so does a guard, each with its sentence: the old table stays
 *   3. a failing check of severity "block" holds the new rows: the run fails with `check_held`, the
 *      next table stays until its owner lets it through (`approveHeld`: a job with the trigger
 *      `approved` that only swaps) or not (`rejectHeld`), or the next refresh replaces it. A failing
 *      "warn" check lets them through and the run says so (`check_warned`)
 *   4. the hook before the swap (shadowSwap.mts beforeSwap): a hold ends the run with its reason
 *   5. the swap, in its own transaction, retried with a growing wait while a reader holds the
 *      lock (STUDIO_WH_SWAP_ATTEMPTS). First the erase marks of the raw tables at the root
 *      (erase.mts), read before the fill and again here, waiting for an erase in flight: when one
 *      raised them meanwhile, the next table goes and the run goes back in the queue
 *      (`erased_meanwhile`), because a fill in flight could not see the erase. Then the rows whose
 *      raw row was erased since the fill go, and the swap
 *   6. after it: the row count and the data version of the model table, as every write does, and the
 *      model tables with `refresh: "after_upstream"` that read it are queued: a chain refreshes one
 *      table after the other, over every hop. A refresh an erase queued (trigger `erase`) queues every
 *      model table that reads it, whatever its `refresh`
 *
 * IN PARTS (refreshParts.mts): a large table whose recipe allows it is not rebuilt; the rows the
 * changed raw rows touch are merged into the live table, with its checks (a failing "block" one: whole,
 * as above). Every run records which way it ran and why (`refreshMode`). A PERIOD (`trigger: "rebuild"`,
 * periodRebuild.mts): the rows of one period are made again in place. Ceilings: refreshCeilings.mts.
 * A large table of things that happened is stored per month (monthParts.mts); its run record says so.
 *
 * A refresh that fails drops its next table (a held one stays); the live table is never touched
 * before the swap. Which model tables follow a load, an erase or a swap: refreshFollowers.mts.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable, nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { IncrementalPlan } from '../../core/dataEngine/recipeIncremental.mts';
import { planRecipe, recipeRoots } from '../../core/dataEngine/queryCompilerRecipe.mts';
import type { ClaimedJob, DataJobQueue } from '../../stores/studioAppData/dataJobQueue.mts';
import { registerJobKind, type JobAnswer, type JobRunContext } from './jobKinds.mts';
import { eraseMarksOf } from './erase.mts';
import { failedText, type CheckResult } from './modelChecks.mts';
import { keepHistory } from './modelHistory.mts';
import { withStorage } from './monthParts.mts';
import { pictureOf } from '../../core/dataEngine/recipeSteps/picture.mts';
import { fillNext, RecipeGuardError, runGuards } from './refreshFill.mts';
import { queueAfterLoad, queueFollowers } from './refreshFollowers.mts';
import { applyCeilings } from './refreshCeilings.mts';
import { afterWholeSwap, analyseAfterMerge, decideParts, dropState, mergeInParts, PartsFallback, partsNextFill, partsNextName, partsPlanOf, upToOf, type PartsDecision } from './refreshParts.mts';
import { partsMode, periodMode, wholeMode, type RefreshMode } from './refreshModes.mts';
import { PeriodHeld, periodOf, rebuildPeriodIn, REBUILD_TRIGGER, type Period } from './periodRebuild.mts';
import { changedRows } from './refreshChanged.mts';
import { publishCounts } from '../goLive/recipeReconcile.mts';
import { beforeSwap, isLockTimeout, swapAttempts, swapIn, swapLockTimeoutMs, swapTableOf, type Run, type SwapTable } from './shadowSwap.mts';
import { realFreshnessDeps, withBuiltFrom, type FreshnessDeps } from './summaryFreshness.mts';

const nodeRequire = createRequire(import.meta.url);

export { queueAfterErase, queueAfterLoad } from './refreshFollowers.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;

export type RefreshApp = { id: string; userId: string; organizationId?: string | null };

export interface RefreshDeps {
    getApp(appId: string): Promise<RefreshApp | null>;
    getModel(app: RefreshApp): Promise<Obj | null>;
    /** One app transaction of the kind `load`. */
    transaction<T>(app: RefreshApp, fn: (run: Run) => Promise<T>): Promise<T>;
    setCount(app: RefreshApp, tableKey: string, count: number): Promise<void>;
    bumpVersion(app: RefreshApp, tableKey: string): Promise<void>;
    wait(ms: number): Promise<void>;
    /** Queue a refresh (the model tables that follow this one). */
    enqueue: DataJobQueue['enqueue'];
    /** The refresh runs of the app (which model tables were ever filled); absent: none counts as unfilled. */
    listRuns?: DataJobQueue['listRuns'];
    /** The learned indexes of a model table (speedLearn.mts learnedIndexesOf); absent: none. */
    learnedIndexes?(app: RefreshApp, tableId: string): Promise<Array<{ name: string; columns: string[]; where: string | null }>>;
    /** A refresh changed rows of a model table (`changed`: added, changed or gone): the `dataReady` triggers that name it start (dataReady.mts). Absent: nobody is told. */
    ready?(e: { appId: string; tableId: string; changed: number }): Promise<unknown>;
    /** The lowest id of a load of one of `tableIds` queued before job `jobId` and not finished (dataJobQueue.mts openBelow); absent: none. */
    openBelow?(app: RefreshApp, tableIds: readonly string[], jobId: string): Promise<number | null>;
    /** The data versions a summary table is built from (summaryFreshness.mts); absent: none recorded. */
    freshness?: FreshnessDeps;
}

/** What a held refresh says after its counts. */
export const HELD_TEXT = 'The table keeps its previous rows until its owner lets the new rows through or not.';

const fail = (errorCode: string, error: string, rows = 0): JobAnswer => ({ status: 'failed', errorCode, error, rowsIn: rows, inserted: 0, updated: 0, deleted: 0, rejected: 0 });
const done = (rows: number, extra: Obj = {}): JobAnswer => ({ status: 'done', rowsIn: rows, inserted: rows, updated: 0, deleted: 0, rejected: 0, ...extra });

/** The swap's view of a model table with its learned indexes too; a learned index that names a column the table lost is left out. */
async function swapTableWithLearned(app: RefreshApp, t: Obj, deps: RefreshDeps): Promise<SwapTable> {
    const table = swapTableOf(t);
    const learned = deps.learnedIndexes ? await deps.learnedIndexes(app, table.id).catch(() => []) : [];
    const columns = new Set(['id', 'created_at', 'updated_at', ...table.fields.map((f) => f.key)]);
    const fit = learned.filter((ix) => ix.columns.every((c) => columns.has(c)));
    return fit.length ? { ...table, indexes: [...(table.indexes ?? []), ...fit] } : table;
}

/** The rows of the next table whose root row is gone since the fill (an erase ran meanwhile). */
async function pruneErased(run: Run, model: Obj, table: SwapTable): Promise<void> {
    const tables = model.tables as Obj[];
    const roots = recipeRoots(model, tables.find((x) => x.id === table.id));
    const root = roots.keepsIds && roots.inputs.length === 1 ? tables.find((x) => x.id === roots.inputs[0] && isRawTable(x)) : null;
    if (!root) return;
    await run(`DELETE FROM ${qi(nextTableName(table.id))} AS n WHERE NOT EXISTS (SELECT 1 FROM ${qi(String(root.key))} AS r WHERE r."id" = n."id")`);
}

/** The erase marks of the tables at the root of a model table, as read before its fill. */
type Marks = { ids: string[]; n: number };

/** A refresh whose fill an erase overtook: back in the queue, its next table dropped (the header, step 5). */
const ERASED_MEANWHILE: JobAnswer = { requeue: true, errorCode: 'erased_meanwhile', error: 'Rows of a person were erased while this model table refreshed, so its new rows were not used. It is refreshed again.' };

/** The swap, retried while a reader holds the lock; answers what stopped it, or how many rows it changed. */
async function swapWithRetries(app: RefreshApp, model: Obj, table: SwapTable, deps: RefreshDeps, o: { rows: number; marks?: Marks; after?: (run: Run) => Promise<void> }): Promise<{ stopped: JobAnswer } | { changed: number; rows?: number }> {
    const { rows, marks } = o;
    const attempts = swapAttempts();
    for (let i = 1; i <= attempts; i++) {
        try {
            const out = await deps.transaction(app, async (run) => {
                if (marks) {
                    await run(`SET LOCAL lock_timeout = ${Math.max(0, Math.floor(swapLockTimeoutMs()))}`);
                    if ((await eraseMarksOf(run, marks.ids, { lock: true })) !== marks.n) return null;
                }
                await pruneErased(run, model, table);
                // Only asked when someone listens: a data-ready trigger is told how many rows changed.
                const changed = deps.ready ? await changedRows(run, table, rows) : rows;
                const swapped = await swapIn(run, table);
                // What the next refresh reads from (refreshParts.mts), and the history of a table of things (modelHistory.mts): with the rows they describe.
                if (swapped.swapped) { await o.after?.(run); await keepHistory(run, model, table.id, table.key); }
                return { ...swapped, changed };
            });
            if (out === null) return { stopped: ERASED_MEANWHILE };
            return out.swapped ? { changed: out.changed, ...(out.rows !== undefined ? { rows: out.rows } : {}) } : { stopped: fail('model_changed', 'The model table changed while it refreshed. Refresh it again.') };
        } catch (err) {
            if (!isLockTimeout(err) || i === attempts) throw err;
            await deps.wait(200 * 2 ** (i - 1));
        }
    }
    throw new Error('the last attempt of a swap answers or throws');
}

async function dropNext(app: RefreshApp, tableId: string, deps: RefreshDeps): Promise<void> {
    await deps.transaction(app, async (run) => {
        await run(`DROP TABLE IF EXISTS ${qi(nextTableName(tableId))}`);
        await run(`DROP TABLE IF EXISTS ${qi(partsNextName(tableId))}`);
    }).catch(() => undefined);
}

function failureOf(err: unknown, jobId: string): JobAnswer {
    const e = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
    const code = e?.code ?? e?.cause?.code;
    if (err instanceof RecipeGuardError) return fail(err.code, `${err.message} The table keeps its previous rows.`);
    if (code === '23505' || code === 'unique_violation') return fail('keys_not_unique', 'Rows of this model table repeat one of its keys. The table keeps its previous rows; change the recipe or the keys.');
    if (isLockTimeout(err)) return fail('swap_busy', 'The model table was in use the whole time, so its new rows could not take its place. The table keeps its previous rows; it is refreshed again later.');
    if (code === '57014' || code === 'statement_timeout') return fail('refresh_timeout', 'The refresh took longer than this installation allows (STUDIO_WH_STATEMENT_TIMEOUT_MS, or STUDIO_WH_REFRESH_SLICE_MS for one slice). The table keeps its previous rows.');
    (nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void }).warn(`[warehouse] refresh ${jobId} failed: ${String(e?.message ?? err)}`);
    return fail('refresh_failed', 'The refresh failed. The table keeps its previous rows.');
}

/** After the swap: the count, the data version, the statistics, the model tables that follow it (all of them after an erase), and the data-ready triggers when rows changed. */
async function afterSwap(app: RefreshApp, model: Obj, table: SwapTable, swapped: { rows: number; changed: number; erase?: boolean }, deps: RefreshDeps): Promise<void> {
    const { rows, changed, erase } = swapped;
    await deps.setCount(app, table.key, rows);
    await deps.bumpVersion(app, table.key);
    await deps.transaction(app, (run) => run(`ANALYZE ${qi(table.key)}`)).catch(() => undefined);
    await queueFollowers(app, model, table.id, deps.enqueue, { listRuns: deps.listRuns, erase });
    if (changed > 0) await deps.ready?.({ appId: app.id, tableId: table.id, changed }).catch(() => undefined);
}

/** Swap in a next table the owner let through (the job's trigger is `approved`). */
async function swapApproved(app: RefreshApp, model: Obj, t: Obj, table: SwapTable, deps: RefreshDeps): Promise<JobAnswer> {
    const next = nextTableName(table.id);
    let counts: { added: number; changed: number; removed: number } | null = null;
    const rows = await deps.transaction(app, async (run) => {
        const { rows: r } = await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(next)]);
        if (r[0]?.present !== true) return null;
        // What the swap changes in the table, counted before it happens (counts only, never a value).
        const liveKey = String(t.key);
        const live = (await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(liveKey)])).rows[0]?.present === true ? liveKey : null;
        counts = await publishCounts(run, live, { sql: `SELECT * FROM ${qi(next)}`, params: [] }, { liveDef: t, draftDef: t }).catch(() => null);
        return Number((await run(`SELECT count(*) AS n FROM ${qi(next)}`)).rows[0]?.n ?? 0);
    });
    if (rows === null) return fail('held_gone', 'There are no held rows to let through: a later refresh replaced them or they were turned down.');
    const swapped = await swapWithRetries(app, model, table, deps, { rows, after: (run) => dropState(run, table.id) });
    if ('stopped' in swapped) return swapped.stopped;
    await afterSwap(app, model, table, { rows: swapped.rows ?? rows, changed: swapped.changed }, deps);
    const c = counts as { added: number; changed: number; removed: number } | null;
    return done(rows, { refreshMode: wholeMode('approved'), ...(c ? { inserted: c.added, updated: c.changed, deleted: c.removed } : {}) });
}

const warned = (checks: CheckResult[]): Obj => {
    const failing = checks.filter((c) => c.failing > 0);
    return failing.length ? { errorCode: 'check_warned', error: `${failedText(failing)} The new rows took the table's place.` } : {};
};

/** What a hook said while letting the rows through, after what the checks said. */
const withNote = (answer: Obj, note: string | undefined): Obj => (note ? { ...answer, errorCode: answer.errorCode ?? 'swap_noted', error: [answer.error, note].filter(Boolean).join(' ') } : answer);

/** Fill, check, hold or swap (the header says how); an error drops the next table. */
async function refreshWhole(job: ClaimedJob, ctx: JobRunContext, at: { app: RefreshApp; model: Obj; t: Obj; table: SwapTable }, o: { plan: IncrementalPlan | null; upTo: number | null; mode: RefreshMode }, deps: RefreshDeps): Promise<JobAnswer> {
    const { app, model, t, table } = at;
    const recorded = { refreshMode: o.mode };
    try {
        const roots = recipeRoots(model, t).inputs;
        const marks: Marks = { ids: roots, n: await deps.transaction(app, (run) => eraseMarksOf(run, roots)) };
        const partsNext = o.upTo !== null ? partsNextFill(model, t, o.plan) : null;
        const filled = await fillNext(model, t, table, app.organizationId ?? null, {
            transaction: (fn) => deps.transaction(app, fn),
            beat: (rows) => ctx.beat({ rowsIn: rows, inserted: rows }),
            partsNext,
        });
        if (filled.stopped || !(await ctx.beat({ rowsIn: filled.rows, inserted: filled.rows }))) {
            await dropNext(app, table.id, deps);
            return ctx.stopping() ? { requeue: true } : { lost: true };
        }
        const blocking = filled.checks.filter((c) => c.failing > 0 && c.severity === 'block');
        if (blocking.length) return { ...fail('check_held', `${failedText(blocking)} ${HELD_TEXT}`, filled.rows), ...recorded };
        const verdict = await deps.transaction(app, (run) => beforeSwap({ appId: app.id, table, nextTable: nextTableName(table.id), rows: filled.rows, run, def: t, app, trigger: job.trigger }));
        // A hook that keeps what it holds holds as a failing "block" check does: the next table waits for its owner.
        if (verdict.hold && verdict.keep) return { ...fail('check_held', `${verdict.reason} ${HELD_TEXT}`, filled.rows), ...recorded };
        if (verdict.hold) { await dropNext(app, table.id, deps); return fail('swap_held', verdict.reason, filled.rows); }
        const after = (run: Run) => afterWholeSwap(run, model, t, { plan: o.plan, upTo: o.upTo, rows: filled.rows, erase: marks.n });
        const swapped = await swapWithRetries(app, model, table, deps, { rows: filled.rows, marks, after });
        if ('stopped' in swapped) { await dropNext(app, table.id, deps); return swapped.stopped; }
        await afterSwap(app, model, table, { rows: swapped.rows ?? filled.rows, changed: swapped.changed, erase: job.trigger === 'erase' }, deps);
        return done(filled.rows, { ...withNote(warned(filled.checks), verdict.note), ...recorded });
    } catch (err) {
        await dropNext(app, table.id, deps);
        return failureOf(err, job.jobId);
    }
}

/** After rows were written in the live table itself (in parts, a period): the statistics when many changed, then as afterSwap. */
async function afterInPlace(app: RefreshApp, model: Obj, table: SwapTable, w: { rows: number; inserted: number; deleted: number }, deps: RefreshDeps): Promise<void> {
    if (analyseAfterMerge(w)) await deps.transaction(app, (run) => run(`ANALYZE ${qi(table.key)}`)).catch(() => undefined);
    await deps.setCount(app, table.key, w.rows);
    const changed = Math.max(w.inserted, w.deleted);
    if (changed > 0) await deps.bumpVersion(app, table.key);
    await queueFollowers(app, model, table.id, deps.enqueue, { listRuns: deps.listRuns });
    if (changed > 0) await deps.ready?.({ appId: app.id, tableId: table.id, changed }).catch(() => undefined);
}

/** The merge of a refresh in parts and what follows it; null when it fell back (the refresh then runs whole, with `fellBack` as its reason). */
async function refreshInParts(at: { app: RefreshApp; model: Obj; t: Obj; table: SwapTable }, d: Extract<PartsDecision, { parts: true }>, deps: RefreshDeps): Promise<{ answer: JobAnswer } | { fellBack: RefreshMode }> {
    const { app, model, t, table } = at;
    let merged;
    try {
        merged = await deps.transaction(app, async (run) => {
            await runGuards(run, model, t);
            return mergeInParts(run, { model, t, table, orgId: app.organizationId ?? null }, d).then(async (m) => { await keepHistory(run, model, table.id, table.key); return m; });
        });
    } catch (err) {
        if (err instanceof PartsFallback) return { fellBack: err.mode };
        throw err;
    }
    await afterInPlace(app, model, table, merged, deps);
    const answer: JobAnswer = { status: 'done', rowsIn: d.changed, inserted: merged.inserted, updated: 0, deleted: merged.deleted, rejected: 0, ...warned(merged.checks), refreshMode: partsMode(d.changed) };
    return { answer };
}

/** A refresh: in parts when refreshParts.mts allows it, else whole (the header). */
async function refreshOnce(job: ClaimedJob, ctx: JobRunContext, at: { app: RefreshApp; model: Obj; t: Obj }, deps: RefreshDeps): Promise<JobAnswer> {
    const { app, model, t } = at;
    const table = await swapTableWithLearned(app, t, deps);
    const plan = partsPlanOf(model, t);
    const where = { app, model, t, table };
    let mode: RefreshMode;
    let openBelow: number | null = null;
    try {
        openBelow = plan?.ok && deps.openBelow ? await deps.openBelow(app, recipeRoots(model, t).inputs, job.jobId) : null;
        const decided = await deps.transaction(app, (run) => decideParts(run, { model, t, plan, jobId: job.jobId, trigger: job.trigger, openBelow }));
        if (decided.parts) {
            const out = await refreshInParts(where, decided, deps);
            if ('answer' in out) return out.answer;
            mode = out.fellBack;
        } else mode = decided.mode;
    } catch (err) {
        return failureOf(err, job.jobId);
    }
    return refreshWhole(job, ctx, where, { plan, upTo: upToOf(job.jobId, openBelow), mode }, deps);
}

/** The rebuild of a period (periodRebuild.mts), and what follows it. */
async function refreshPeriod(job: ClaimedJob, at: { app: RefreshApp; model: Obj; t: Obj }, p: Period, deps: RefreshDeps): Promise<JobAnswer> {
    const { app, model, t } = at;
    const table = swapTableOf(t);
    let out;
    try {
        out = await deps.transaction(app, (run) => rebuildPeriodIn(run, { model, t, table, orgId: app.organizationId ?? null }, p).then(async (r) => { await keepHistory(run, model, table.id, table.key); return r; }));
    } catch (err) {
        if (err instanceof PeriodHeld) return fail('check_held_period', `${failedText(err.checks.filter((c) => c.failing > 0 && c.severity === 'block'))} The table keeps its rows; the period was not rebuilt.`);
        if ((err as { code?: unknown })?.code === '42P01') return fail('table_not_filled', 'This model table has no rows yet: refresh it first.');
        return failureOf(err, job.jobId);
    }
    const rows = out.rows ?? await deps.transaction(app, async (run) => Number((await run(`SELECT count(*) AS n FROM ${qi(table.key)}`)).rows[0]?.n ?? 0));
    await afterInPlace(app, model, table, { ...out, rows }, deps);
    return { status: 'done', rowsIn: out.inserted, inserted: out.inserted, updated: 0, deleted: out.deleted, rejected: 0, ...warned(out.checks), refreshMode: periodMode(p, out.inserted) };
}

/** Run a claimed refresh job (the header says how). */
export async function runRefreshJob(job: ClaimedJob, ctx: JobRunContext, deps: RefreshDeps = realRefreshDeps()): Promise<JobAnswer> {
    const app = await deps.getApp(job.appId);
    if (!app) return fail('model_gone', 'The app of this refresh no longer exists.');
    const model = await deps.getModel(app);
    const t = (isObject(model) && Array.isArray(model.tables) ? model.tables as unknown[] : []).find((x): x is Obj => isObject(x) && x.id === job.tableId && isModelTable(x));
    if (!model || !t) return fail('model_gone', 'This model table is no longer in the data model.');
    const plan = planRecipe(model, t);
    if (plan.errors.length) return fail('recipe_invalid', `The recipe cannot run: ${plan.errors[0]}`);
    // The run record says it when the table is stored per month, and in how many parts.
    const stored = (answer: JobAnswer): Promise<JobAnswer> => withStorage(answer, String(t.key), (fn) => deps.transaction(app, fn));
    if (job.trigger === 'approved') {
        try { return await swapApproved(app, model, t, swapTableOf(t), deps).then(stored); } catch (err) { return failureOf(err, job.jobId); }
    }
    if (job.trigger === REBUILD_TRIGGER && pictureOf(t)) return fail('period_picture', 'A picture in time keeps its past periods as they were taken, so a period of it is not rebuilt.');
    const period = job.trigger === REBUILD_TRIGGER ? periodOf(job.payload) : undefined;
    if (period === null) return fail('period_invalid', 'The period to rebuild is not a date field with a start and an end.');
    return withBuiltFrom(app, model, t, deps.freshness, () => (period ? refreshPeriod(job, { app, model, t }, period, deps) : refreshOnce(job, ctx, { app, model, t }, deps))).then(stored);
}

/**
 * The listener of a finished load (loadEvents.mts): rows changed, so the model tables that follow
 * the raw table refresh. The one path from a load to its followers.
 */
export async function queueAfterLoadEvent(e: { appId: string; tableId: string; changed: number }, deps: Pick<RefreshDeps, 'getApp' | 'getModel'> = realRefreshDeps(), queue?: Pick<DataJobQueue, 'enqueue'> & Partial<Pick<DataJobQueue, 'listRuns'>>): Promise<number> {
    if (!(e.changed > 0)) return 0;
    const app = await deps.getApp(e.appId);
    const model = app ? await deps.getModel(app) : null;
    if (!app || !model) return 0;
    const q = queue ?? (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue();
    return queueAfterLoad(app, model, e.tableId, q);
}

/** Let held rows through: queue the job that swaps them in. */
export async function approveHeld(app: RefreshApp, tableId: string, queue: Pick<DataJobQueue, 'enqueue'>): Promise<{ jobId: string }> {
    const { jobId } = await queue.enqueue({ appId: app.id, orgId: app.organizationId ?? null, tableId, kind: 'refresh', lane: 'write', trigger: 'approved' });
    return { jobId };
}

/** Whether a model table has held rows waiting (its next table, outside a running refresh). */
export async function hasHeld(app: RefreshApp, tableId: string, deps: Pick<RefreshDeps, 'transaction'> = realRefreshDeps()): Promise<boolean> {
    return deps.transaction(app, async (run) => (await run('SELECT to_regclass(?) IS NOT NULL AS present', [qi(nextTableName(tableId))])).rows[0]?.present === true);
}

/** Turn held rows down: the next table goes, the live table keeps its rows. Answers whether there were any. */
export async function rejectHeld(app: RefreshApp, tableId: string, deps: Pick<RefreshDeps, 'transaction'> = realRefreshDeps()): Promise<boolean> {
    const next = qi(nextTableName(tableId));
    return deps.transaction(app, async (run) => {
        if ((await run('SELECT to_regclass(?) IS NOT NULL AS present', [next])).rows[0]?.present !== true) return false;
        await run(`DROP TABLE ${next}`);
        await run(`DROP TABLE IF EXISTS ${qi(partsNextName(tableId))}`);
        return true;
    });
}

export function realRefreshDeps(): RefreshDeps {
    return {
        getApp: async (appId) => {
            const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<RefreshApp | null> }).getStudioApp(appId);
            return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null } : null;
        },
        getModel: async (app) => (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(app.id, app.userId))?.model ?? null,
        transaction: (app, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: { kind: string }, f: (run: Run) => Promise<T>) => Promise<T> }).transaction(app.userId, app.id, { kind: 'load' },
            async (run) => { await applyCeilings(run); return fn(run); }),
        setCount: async (app, key, count) => { await (nodeRequire('../../stores/studioAppData/rowCounts') as { setRowCount: (a: string, k: string, n: number, o: string) => Promise<unknown> }).setRowCount(app.id, key, count, app.userId); },
        bumpVersion: (app, key) => (nodeRequire('../actionExecutor/bookkeeping.mts') as typeof import('../actionExecutor/bookkeeping.mts')).bumpVersion(app, key),
        wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); }),
        enqueue: (input) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().enqueue(input),
        listRuns: (appId, o) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().listRuns(appId, o),
        openBelow: (app, tableIds, jobId) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().openBelow(app.id, tableIds, jobId),
        ready: (e) => (nodeRequire('./dataReady.mts') as typeof import('./dataReady.mts')).announceDataReady(e),
        freshness: realFreshnessDeps(),
        learnedIndexes: (app, tableId) => (nodeRequire('./speedLearn.mts') as typeof import('./speedLearn.mts')).learnedIndexesOf(app.id, tableId,
            (nodeRequire('../../stores/studioAppData/questionLog.mts') as typeof import('../../stores/studioAppData/questionLog.mts')).questionLogStore()),
    };
}

registerJobKind({
    kind: 'refresh', lane: 'write', owner: 'warehouse model tables (appStudio/warehouse/refreshRun.mts)', needsWarehouse: true,
    run: (job, ctx) => runRefreshJob(job, ctx),
});
