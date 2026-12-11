/**
 * The derive rules of a table over the rows it ALREADY holds: the backfill job (rules were added
 * or changed after the rows came in, or a write could not derive), and its dry run.
 *
 * THE JOB reads the table a page at a time by row id (PAGE_ROWS rows, a keyset: no offset that
 * gets slower as it goes), runs the compiled rules over the page, and writes only the rows whose
 * derived fields differ from what is stored, through actionExecutor/guardedUpdates.mts: a guarded
 * update (nothing is written when the stored value is the same after all), set-based on Postgres
 * (a page is two statements in ONE batch, so one transaction), one statement per row on SQLite in
 * batches of the engine's limit (MAX_BATCH_STATEMENTS). Only the rules' target fields are written. No record trigger fires, as for an
 * import. Saved inputs guard each write. On a conflict, the stale pass retries the table.
 * A details set upserts its rows on the link field, with parent inputs checked around the write.
 *
 * ONE JOB PER TABLE, with its progress in studio_app_table_jobs (stores/studioAppData/tableJobs.mts):
 * a second start is refused (409 derive_busy), the job writes its row after every page and at
 * least every HEARTBEAT_SECONDS, and a job the server stopped shows as interrupted. Running it
 * again finishes the rest: a row that already has its values is not written again. A job that
 * finishes clears the table's stale mark (deriveSync.mts) when the mark is older than the job,
 * and records which rules it ran (a hash), so `pending` can say the rules changed since.
 *
 * Not all or nothing: a page that was written stays written when a later one fails. Rows a link
 * rule added to another table stay too. A rule that could not run over a whole page (the sandbox
 * had no slot or refused the batch, the linked table refused new rows) leaves that page's stored
 * values of its targets alone and stops the job as failed; running it again does the rest. A job
 * that fails stores a sentence for the owner that names the step it stopped in (FAILED_STEPS),
 * never the database's words or a value of a row; the server log has the error.
 *
 * THE DRY RUN does the same reading and comparing and writes nothing: how many rows would change,
 * with the first few as before/after, and how many details rows would be made or changed. It
 * looks at no more than STUDIO_DERIVE_DRY_RUN_ROWS rows (default 100,000, 0 = no limit), so it
 * stays an answer to wait for.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { DeriveSessionOpts } from './deriveSession.mts';
import { countRows, readPage, storedFields, type RowSnapshot, type RowsDeps } from './deriveRows.mts';
import { ruleSetsOf, rulesHashOf, tableForRun, type DeriveField, type DeriveRule, type DeriveTable, type DetailsDestination, type Obj } from './deriveShape.mts';
import { openRuleSets, type RuleSetsRun } from './deriveSets.mts';
import { parentInputsChanged, writeDetailsPage, type DetailsWriteDeps, type PageDetails } from './deriveDetailsWrite.mts';
import type { JobProgress, TableJob, TableJobStore } from '../../stores/studioAppData/tableJobs.mts';
import type { GuardedFailure } from '../actionExecutor/guardedUpdates.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
const log = nodeRequire('../../telemetry/log') as { warn: (m: string) => void };

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[] };
type Statement = { sql: string; params: unknown[] };
type Ctx = { app: App; model: Model; table: DeriveTable };

/** Rows per page, and so per transaction. */
export const PAGE_ROWS = 1000;
export const JOB_KIND = 'derive';
/** STUDIO_DERIVE_DRY_RUN_ROWS: the rows a dry run looks at, at most (0 = no limit). */
export const DEFAULT_DRY_RUN_ROWS = 100_000;
export const DEFAULT_SAMPLE = 20;
export const MAX_SAMPLE = 100;
/** A sandbox slot a dry run or a try-out waits for, at most (a job waits as long as an import does). */
export const INTERACTIVE_SLOT_WAIT_MS = 5000;

/** The steps of a job, each with the sentence a job that stopped in it stores for the owner. */
export const FAILED_STEPS = Object.freeze({
    read: 'The run stopped while reading the stored rows.',
    rules: 'The run stopped while running the rules over a page of rows.',
    write: 'The run stopped while writing the changed rows into the table.',
    details: 'The run stopped while writing the rows of a details table.',
    unavailable: 'A rule could not run over a whole page of rows (no free sandbox slot, or a linked table refused new rows).',
});
export type JobStep = keyof typeof FAILED_STEPS;
const FAILED_AFTER = ' The rows it changed until then keep their new values; running it again does the rest.';

/** The sentence a job that stopped in `step` stores. */
export const failedText = (step: JobStep): string => FAILED_STEPS[step] + FAILED_AFTER;

/** The step a stored failure sentence names, or null (an older job, another kind). */
export function failedStepOf(error: string | undefined | null): JobStep | null {
    if (!error) return null;
    return (Object.keys(FAILED_STEPS) as JobStep[]).find((step) => error === failedText(step)) ?? null;
}

export type BackfillDeps = RowsDeps & {
    jobs?: TableJobStore;
    batch?: (ownerId: string, appId: string, statements: Statement[]) => Promise<unknown>;
    dialect?: () => string;
    bumpVersion?: (app: App, tableKey: string) => Promise<void>;
    /** What the rules reach outside a row with (deriveSession.mts). */
    session?: DeriveSessionOpts['deps'];
    /** How a details set writes its table (deriveDetails.mts). */
    details?: DetailsWriteDeps;
    /** Ms between two beats of a job that is inside a slow page (a test shortens it). */
    heartbeatMs?: number;
};

type Seams = {
    jobs: TableJobStore;
    batch: NonNullable<BackfillDeps['batch']>;
    dialect: () => string;
    bumpVersion: NonNullable<BackfillDeps['bumpVersion']>;
    heartbeatMs: number;
};

function jobsMod() {
    return nodeRequire('../../stores/studioAppData/tableJobs.mts') as typeof import('../../stores/studioAppData/tableJobs.mts');
}

function seamsOf(deps: BackfillDeps): Seams {
    const db = () => nodeRequire('../../stores/studioAppDbStore') as { batch: Seams['batch'] };
    return {
        jobs: deps.jobs || jobsMod().tableJobStore(),
        batch: deps.batch || ((...a) => db().batch(...a)),
        dialect: deps.dialect || (() => (nodeRequire('../../utils/engineFlag') as { getDialect: () => string }).getDialect()),
        bumpVersion: deps.bumpVersion || ((app, tableKey) => (nodeRequire('../actionExecutor/bookkeeping.mts') as { bumpVersion: Seams['bumpVersion'] }).bumpVersion(app, tableKey)),
        heartbeatMs: deps.heartbeatMs ?? jobsMod().HEARTBEAT_SECONDS * 1000,
    };
}

function upsert() {
    return nodeRequire('../actionExecutor/upsertByKey.mts') as typeof import('../actionExecutor/upsertByKey.mts');
}

const pick = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));
const pickPresent = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]));

export { rulesHashOf };

export type Diff = { id: string; before: Obj; after: Obj };

/** The rows whose `targets` in `next` (by index) differ from what `stored` holds. */
export function diffsOf(table: DeriveTable, stored: Obj[], next: Obj[], targets: string[]): Diff[] {
    const fieldMap = new Map((table.fields || []).map((field) => [field.key, field]));
    const diffs: Diff[] = [];
    stored.forEach((row, i) => {
        const after = pick(next[i], targets);
        if (!upsert().sameRow(row, after, fieldMap, [])) diffs.push({ id: String(row.id), before: pick(row, targets), after });
    });
    return diffs;
}

/**
 * Write changed rows as guarded updates (actionExecutor/guardedUpdates.mts: set-based on Postgres,
 * split to the engine's batch limit); answers how many really changed. The data version goes up
 * once when anything changed, also when a later batch failed after an earlier one committed (the
 * error then carries those rows as `written`).
 */
export async function writeDiffs(ctx: Pick<Ctx, 'app' | 'table'>, diffs: Diff[], deps: Pick<BackfillDeps, 'batch' | 'dialect' | 'bumpVersion' | 'snapshots'> = {}): Promise<number> {
    if (!diffs.length) return 0;
    const seams = seamsOf(deps);
    const { runGuardedUpdates } = nodeRequire('../actionExecutor/guardedUpdates.mts') as typeof import('../actionExecutor/guardedUpdates.mts');
    let changed = 0;
    try {
        const rows = diffs.map((d) => ({ id: d.id, values: d.after, expected: deps.snapshots?.get(d.id) }));
        [changed] = await runGuardedUpdates(ctx.table as never, [rows], {
            dialect: seams.dialect(), batch: (statements: Statement[]) => seams.batch(ctx.app.userId, ctx.app.id, statements),
        });
    } catch (e) {
        changed = (e as GuardedFailure).changed?.[0] ?? 0;
        throw Object.assign(e as Error, { written: changed });
    } finally {
        if (changed) await seams.bumpVersion(ctx.app, ctx.table.key);
    }
    return changed;
}

type Page = { diffs: Diff[]; details: PageDetails[]; failedRules: string[]; snapshots: Map<string, RowSnapshot> };

type Sweep = {
    ctx: Ctx;
    run: RuleSetsRun;
    deps: BackfillDeps;
    /** The rows to look at, at most (0 = all). */
    maxRows: number;
    /** The table as stored, whose columns are read (default ctx.table; a dry run of draft fields reads only what exists). */
    stored?: DeriveTable;
    /** A write uses the same inputs it read, even when another writer changed the row. */
    snapshot?: boolean;
    /**
     * A page was handled: its changed rows, its details rows, the totals so far, and the rules that
     * could not run over the page as a whole (their targets were left as stored). False stops the sweep.
     */
    onPage: (page: Page, progress: JobProgress) => Promise<boolean>;
    /** Told the step the sweep goes into (a job names it when it fails). */
    step?: (step: JobStep) => void;
};

/** Every set over one page: the fields set's targets into the rows, the details sets as rows of their own. */
async function derivePage(run: RuleSetsRun, page: Obj[]): Promise<{ rows: Obj[]; details: PageDetails[]; errors: number; failedRules: string[] }> {
    let rows = page;
    const details: PageDetails[] = [];
    let errors = 0;
    const failedRules: string[] = [];
    for (const opened of run.sets) {
        const out = await opened.session.apply(rows);
        errors += out.errors;
        failedRules.push(...out.failedRules);
        const targets = opened.session.targets;
        if (!opened.details) { rows = out.rows; continue; }
        details.push({ target: opened.details, targets, rows: out.rows.map((row, i) => ({ id: String(page[i].id), values: pickPresent(row, targets) })) });
    }
    return { rows, details, errors, failedRules };
}

/** Page through the table and hand every page's changes to `onPage`. */
async function sweep(s: Sweep): Promise<JobProgress> {
    const { table, app } = s.ctx;
    const columns: DeriveField[] = storedFields(s.stored ?? table, [...s.run.sources, ...s.run.targets]);
    const progress: JobProgress = { done: 0, changed: 0, errors: 0 };
    let after: string | null = null;
    for (;;) {
        const limit = s.maxRows > 0 ? Math.min(PAGE_ROWS, s.maxRows - progress.done) : PAGE_ROWS;
        if (limit <= 0) break;
        s.step?.('read');
        const snapshots = new Map<string, RowSnapshot>();
        const page: Obj[] = await readPage(app, table, columns, { after, limit }, s.snapshot ? { ...s.deps, snapshots } : s.deps);
        if (!page.length) break;
        s.step?.('rules');
        const out = await derivePage(s.run, page);
        progress.done += page.length;
        progress.errors += out.errors;
        after = String(page[page.length - 1].id);
        const diffs = diffsOf(table, page, out.rows, s.run.targets);
        if (!(await s.onPage({ diffs, details: out.details, failedRules: out.failedRules, snapshots }, progress)) || page.length < limit) break;
    }
    return progress;
}

function assertRules(table: DeriveTable, rules?: DeriveRule[]): void {
    if (!(rules ? rules.length : ruleSetsOf(table).length)) throw new HttpError(409, 'no_derive_rules', 'This table has no rules to run.');
}

type JobRun = { jobId: string; ctx: Ctx; deps: BackfillDeps; seams: Seams; progress: JobProgress; at: { step: JobStep } };

/** Details writes happen in another table. Recheck parent inputs and queue a fresh pass if they moved. */
async function writePageDetails(job: JobRun, page: Page): Promise<boolean> {
    if (!page.details.length) return false;
    const written = new Map(page.diffs.map((diff) => [diff.id, diff.after]));
    const changed = () => parentInputsChanged(job.ctx, page.snapshots, written, job.deps);
    if (await changed()) return true;
    job.progress.changed += await writeDetailsPage(job.ctx, page.details, job.deps.details, false);
    return changed();
}

/** One page of the job written: its changed rows, its details rows, its progress. Answers whether the job is still the running one. */
async function writePage(job: JobRun, page: Page, p: JobProgress): Promise<boolean> {
    const { ctx, seams, progress } = job;
    job.at.step = 'write';
    let written: number;
    try {
        written = await writeDiffs(ctx, page.diffs, { ...seams, snapshots: page.snapshots });
        progress.changed += written;
    } catch (e) {
        // What a batch that committed before the failure changed is changed all the same.
        progress.changed += Number((e as { written?: number }).written) || 0;
        throw e;
    }
    job.at.step = 'details';
    // A target a failed rule left out of a row is not written (deriveDetailsWrite.mts writeDetails).
    if (written < page.diffs.length || await writePageDetails(job, page)) {
        await seams.jobs.markStale(ctx.app.id, ctx.table.id, 'concurrent_write');
    }
    progress.done = p.done;
    progress.errors = p.errors;
    const alive = await seams.jobs.beat(job.jobId, progress);
    // A rule that could not run over a whole page (no sandbox slot, a linked table that is full) stops the job.
    if (page.failedRules.length) {
        job.at.step = 'unavailable';
        throw new Error(`rules ${page.failedRules.join(', ')} could not run over a page`);
    }
    return alive;
}

/** The job itself, from its first page to its outcome. Never throws: a failure is the job's outcome. */
async function runJob(jobId: string, ctx: Ctx, run: RuleSetsRun, opts: { deps: BackfillDeps; seams: Seams }): Promise<void> {
    const { deps, seams } = opts;
    const job: JobRun = { jobId, ctx, deps, seams, progress: { done: 0, changed: 0, errors: 0 }, at: { step: 'read' } };
    let alive = true;
    // A page inside a slow code rule still says the job is alive.
    const timer = setInterval(() => { seams.jobs.beat(jobId, job.progress).then((ok) => { alive = alive && ok; }, () => {}); }, seams.heartbeatMs);
    timer.unref();
    try {
        await sweep({
            ctx, run, deps, maxRows: 0, snapshot: true,
            step: (step) => { job.at.step = step; },
            onPage: async (page, p) => {
                alive = (await writePage(job, page, p)) && alive;
                return alive;
            },
        });
        if (alive) {
            await seams.jobs.finish(jobId, 'done', job.progress);
            // Only the marks made before the job started (by the database's clock): a later write keeps its mark.
            await seams.jobs.clearStale?.(ctx.app.id, ctx.table.id, jobId);
        }
    } catch (e) {
        // The log has the error; the owner reads a sentence of ours that names the step, never the database's words.
        log.warn(`[derive] job ${jobId} over ${ctx.app.id}/${ctx.table.id} failed while ${job.at.step}: ${String((e as Error)?.message || e).slice(0, 200)}`);
        await seams.jobs.finish(jobId, 'failed', job.progress, failedText(job.at.step)).catch(() => {});
    } finally {
        clearInterval(timer);
        run.close();
    }
}

/**
 * Start the table's rules over its rows. Answers at once with the job; `finished` settles when
 * the job is over (a test awaits it). Throws 409 derive_busy when a job for the table is running.
 * An onlyOnWrite rule (deriveShape.mts ExprRule) is left out: a run from the old field would overwrite the new version's writes.
 */
export async function startBackfill(ctx: Ctx, deps: BackfillDeps = {}): Promise<{ jobId: string; status: 'running'; finished: Promise<void> }> {
    assertRules(ctx.table);
    const runCtx: Ctx = { ...ctx, table: tableForRun(ctx.table) };
    if (!ruleSetsOf(runCtx.table).length) throw new HttpError(409, 'derive_held', 'The only rules of this table keep the new field of a field change current: they run on each write until that change is finished.');
    const seams = seamsOf(deps);
    const run = openRuleSets(runCtx, { deps: deps.session });
    let jobId: string | null = null;
    try {
        jobId = await seams.jobs.start(ctx.app.id, ctx.table.id, JOB_KIND, await countRows(ctx.app, ctx.table, deps), rulesHashOf(ctx.table));
    } finally {
        if (jobId === null) run.close();
    }
    if (jobId === null) throw new HttpError(409, 'derive_busy', 'The rules are already running over this table. Wait until that run is done.');
    return { jobId, status: 'running', finished: runJob(jobId, runCtx, run, { deps, seams }) };
}

/** The newest job over the table, or null; a failed one says in which step it stopped (`failedStep`). */
export async function backfillStatus(ctx: Pick<Ctx, 'app' | 'table'>, deps: BackfillDeps = {}): Promise<(TableJob & { failedStep?: JobStep }) | null> {
    const job = await seamsOf(deps).jobs.latest(ctx.app.id, ctx.table.id, JOB_KIND);
    const step = job?.status === 'failed' ? failedStepOf(job.error) : null;
    return job && step ? { ...job, failedStep: step } : job;
}

export type Pending = {
    /** The rules changed after the last run that finished (or none finished yet): stored rows may not have their values. */
    rulesChanged: boolean;
    /** A write could not derive its rows (no sandbox slot, a set-based update): the background pass will run the rules. */
    stale: boolean;
};

/** What the table's stored derived values may lack (false, false when it has no rules). */
export async function backfillPending(ctx: Pick<Ctx, 'app' | 'table'>, deps: BackfillDeps = {}): Promise<Pending> {
    if (!ruleSetsOf(ctx.table).length) return { rulesChanged: false, stale: false };
    const jobs = seamsOf(deps).jobs;
    const [hash, mark] = await Promise.all([jobs.lastDoneHash(ctx.app.id, ctx.table.id, JOB_KIND), jobs.staleOf(ctx.app.id, ctx.table.id)]);
    return { rulesChanged: hash !== rulesHashOf(ctx.table), stale: mark !== null };
}

export type DryRun = {
    dryRun: true;
    /** Rows looked at. */
    rows: number;
    wouldChange: number;
    sample: Diff[];
    errors: number;
    /** Rows the table holds (more than `rows` when the dry run stopped at its limit). */
    total: number;
    /** Rows of details tables that would be made or changed. */
    detailsWouldChange: number;
};

/** The id a set of unsaved rules for a details table goes by in a dry run. */
export const TRY_SET_ID = 'ds_tryout0';

/** The table with unsaved `rules` instead of its own: for its fields, or (with a destination) for one details table. */
export function tableWithRules(table: DeriveTable, rules: DeriveRule[], destination?: DetailsDestination | null): DeriveTable {
    return destination
        ? { ...table, derive: undefined, deriveDetails: [{ id: TRY_SET_ID, destination, rules }] }
        : { ...table, derive: rules, deriveDetails: undefined };
}

/**
 * What a run would change, without writing: `rules` instead of the table's own tries unsaved rules
 * (for fields of the row, or with `destination` for a details table). `stored` is the table as
 * stored when `ctx.table` carries draft fields that are no columns yet: only its columns are read,
 * and a draft target counts as empty.
 */
export async function dryRunBackfill(ctx: Ctx, opts: { sample?: number; rules?: DeriveRule[]; destination?: DetailsDestination | null; stored?: DeriveTable } = {}, deps: BackfillDeps = {}): Promise<DryRun> {
    assertRules(ctx.table, opts.rules);
    const keep = Math.min(MAX_SAMPLE, Math.max(0, Math.floor(opts.sample ?? DEFAULT_SAMPLE)));
    // What a run would change: without the onlyOnWrite rules a run leaves out (startBackfill).
    const table = opts.rules ? tableWithRules(ctx.table, opts.rules, opts.destination) : tableForRun(ctx.table);
    const run = openRuleSets({ ...ctx, table }, { dryRun: true, codeSlotWaitMs: INTERACTIVE_SLOT_WAIT_MS, deps: deps.session });
    const sample: Diff[] = [];
    let wouldChange = 0;
    let detailsWouldChange = 0;
    try {
        const progress = await sweep({
            ctx: { ...ctx, table }, run, deps, stored: opts.stored, maxRows: envInt('STUDIO_DERIVE_DRY_RUN_ROWS', DEFAULT_DRY_RUN_ROWS, { min: 0 }),
            onPage: async (page) => {
                wouldChange += page.diffs.length;
                for (const diff of page.diffs) if (sample.length < keep) sample.push(diff);
                detailsWouldChange += await writeDetailsPage(ctx, page.details, deps.details, true);
                return true;
            },
        });
        return { dryRun: true, rows: progress.done, wouldChange, sample, errors: progress.errors, total: await countRows(ctx.app, opts.stored ?? ctx.table, deps), detailsWouldChange };
    } finally {
        run.close();
    }
}
