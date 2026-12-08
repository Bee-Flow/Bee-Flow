/**
 * The derive rules of a table over the rows it ALREADY holds: the backfill job (rules were added
 * or changed after the rows came in, or a write could not derive), and its dry run. Every rule
 * set of the table runs (deriveSets.mts): the fields of the row and the details tables.
 *
 * THE JOB reads the table a page at a time by row id (PAGE_ROWS rows, a keyset: no offset that
 * gets slower as it goes), runs the compiled rules over the page, and writes only the rows whose
 * derived fields differ from what is stored: one guarded UPDATE per changed row
 * (actionExecutor/upsertByKey.mts compileGuardedUpdate: nothing is written when the stored value
 * is the same after all), the page's updates as ONE batch, which the engine runs in one
 * transaction. Only the rules' target fields are written. No record trigger fires, as for an
 * import. After a page that changed something the table's data version goes up. A details set
 * writes its table by an upsert on the link field per page (deriveDetails.mts): a details row is
 * made for a row that has none, changed where a value differs, left alone otherwise.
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
 * values of its targets alone and stops the job as failed; running it again does the rest.
 *
 * THE DRY RUN does the same reading and comparing and writes nothing: how many rows would change,
 * with the first few as before/after, and how many details rows would be made or changed. It
 * looks at no more than STUDIO_DERIVE_DRY_RUN_ROWS rows (default 100,000, 0 = no limit), so it
 * stays an answer to wait for.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { DeriveSessionOpts } from './deriveSession.mts';
import { countRows, readPage, storedFields, type RowsDeps } from './deriveRows.mts';
import { ruleSetsOf, type DeriveField, type DeriveRule, type DeriveTable, type DetailsDestination, type Obj } from './deriveShape.mts';
import { openRuleSets, type RuleSetsRun } from './deriveSets.mts';
import type { DetailsTarget } from './deriveDetails.mts';
import { writeDetails, type DetailsWriteDeps } from './deriveDetailsWrite.mts';
import type { JobProgress, TableJob, TableJobStore } from '../../stores/studioAppData/tableJobs.mts';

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

const FAILED = 'The run stopped on an error. The rows it changed until then keep their new values; running it again does the rest.';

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

const changesAt = (results: unknown, i: number): number => (Array.isArray(results) ? Number((results[i] as { changes?: number })?.changes) || 0 : 0);
const pick = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));
const pickPresent = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]]));

/** A hash of the table's rules: what a job ran, so a later look can tell the rules changed since. */
export function rulesHashOf(table: Pick<DeriveTable, 'derive' | 'deriveDetails'>): string {
    return createHash('sha256').update(JSON.stringify([table.derive ?? null, table.deriveDetails ?? null])).digest('hex').slice(0, 24);
}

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

/** Write changed rows as one batch of guarded updates; answers how many really changed. */
export async function writeDiffs(ctx: Pick<Ctx, 'app' | 'table'>, diffs: Diff[], deps: Pick<BackfillDeps, 'batch' | 'dialect' | 'bumpVersion'> = {}): Promise<number> {
    if (!diffs.length) return 0;
    const seams = seamsOf(deps);
    const dialect = seams.dialect();
    const statements = diffs.map((diff) => upsert().compileGuardedUpdate(ctx.table as never, diff.id, diff.after, dialect)).filter((st): st is Statement => st !== null);
    if (!statements.length) return 0;
    const results = await seams.batch(ctx.app.userId, ctx.app.id, statements);
    let changed = 0;
    statements.forEach((_s, i) => { if (changesAt(results, i) > 0) changed += 1; });
    if (changed) await seams.bumpVersion(ctx.app, ctx.table.key);
    return changed;
}

/** The details rows of one page and one set: the set's table, the fields it writes and the rows. */
type PageDetails = { target: DetailsTarget; targets: string[]; rows: Array<{ id: string; values: Obj }> };
type Page = { diffs: Diff[]; details: PageDetails[]; failedRules: string[] };

type Sweep = {
    ctx: Ctx;
    run: RuleSetsRun;
    deps: BackfillDeps;
    /** The rows to look at, at most (0 = all). */
    maxRows: number;
    /** The table as stored, whose columns are read (default ctx.table; a dry run of draft fields reads only what exists). */
    stored?: DeriveTable;
    /**
     * A page was handled: its changed rows, its details rows, the totals so far, and the rules that
     * could not run over the page as a whole (their targets were left as stored). False stops the sweep.
     */
    onPage: (page: Page, progress: JobProgress) => Promise<boolean>;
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
        const page: Obj[] = await readPage(app, table, columns, { after, limit }, s.deps);
        if (!page.length) break;
        const out = await derivePage(s.run, page);
        progress.done += page.length;
        progress.errors += out.errors;
        after = String(page[page.length - 1].id);
        const diffs = diffsOf(table, page, out.rows, s.run.targets);
        if (!(await s.onPage({ diffs, details: out.details, failedRules: out.failedRules }, progress)) || page.length < limit) break;
    }
    return progress;
}

/** The details rows of a page, written (or, `dryRun`, counted): how many were made or changed. */
async function pageDetails(ctx: Ctx, details: PageDetails[], deps: BackfillDeps, dryRun: boolean): Promise<number> {
    let n = 0;
    for (const d of details) {
        const res = await writeDetails(ctx, d.target, d.rows, { targets: d.targets, dryRun, deps: deps.details });
        n += res.inserted + res.updated;
    }
    return n;
}

function assertRules(table: DeriveTable, rules?: DeriveRule[]): void {
    if (!(rules ? rules.length : ruleSetsOf(table).length)) throw new HttpError(409, 'no_derive_rules', 'This table has no rules to run.');
}

/** The job itself, from its first page to its outcome. Never throws: a failure is the job's outcome. */
async function runJob(jobId: string, ctx: Ctx, run: RuleSetsRun, opts: { deps: BackfillDeps; seams: Seams }): Promise<void> {
    const { deps, seams } = opts;
    const progress: JobProgress = { done: 0, changed: 0, errors: 0 };
    let alive = true;
    // A page inside a slow code rule still says the job is alive.
    const timer = setInterval(() => { seams.jobs.beat(jobId, progress).then((ok) => { alive = alive && ok; }, () => {}); }, seams.heartbeatMs);
    timer.unref();
    try {
        await sweep({
            ctx, run, deps, maxRows: 0,
            onPage: async (page, p) => {
                progress.changed += await writeDiffs(ctx, page.diffs, seams);
                // A target a failed rule left out of a row is not written (deriveDetailsWrite.mts writeDetails).
                progress.changed += await pageDetails(ctx, page.details, deps, false);
                progress.done = p.done;
                progress.errors = p.errors;
                alive = (await seams.jobs.beat(jobId, progress)) && alive;
                // A rule that could not run over a whole page (no sandbox slot, a linked table that is full) stops the job.
                if (page.failedRules.length) throw new Error(`rules ${page.failedRules.join(', ')} could not run over a page`);
                return alive;
            },
        });
        if (alive) {
            await seams.jobs.finish(jobId, 'done', progress);
            // Only the marks made before the job started (by the database's clock): a later write keeps its mark.
            await seams.jobs.clearStale?.(ctx.app.id, ctx.table.id, jobId);
        }
    } catch (e) {
        log.warn(`[derive] job ${jobId} over ${ctx.app.id}/${ctx.table.id} failed: ${String((e as Error)?.message || e).slice(0, 200)}`);
        await seams.jobs.finish(jobId, 'failed', progress, FAILED).catch(() => {});
    } finally {
        clearInterval(timer);
        run.close();
    }
}

/**
 * Start the table's rules over its rows. Answers at once with the job; `finished` settles when
 * the job is over (a test awaits it). Throws 409 derive_busy when a job for the table is running.
 */
export async function startBackfill(ctx: Ctx, deps: BackfillDeps = {}): Promise<{ jobId: string; status: 'running'; finished: Promise<void> }> {
    assertRules(ctx.table);
    const seams = seamsOf(deps);
    const run = openRuleSets(ctx, { deps: deps.session });
    let jobId: string | null = null;
    try {
        jobId = await seams.jobs.start(ctx.app.id, ctx.table.id, JOB_KIND, await countRows(ctx.app, ctx.table, deps), rulesHashOf(ctx.table));
    } finally {
        if (jobId === null) run.close();
    }
    if (jobId === null) throw new HttpError(409, 'derive_busy', 'The rules are already running over this table. Wait until that run is done.');
    return { jobId, status: 'running', finished: runJob(jobId, ctx, run, { deps, seams }) };
}

/** The newest job over the table, or null. */
export async function backfillStatus(ctx: Pick<Ctx, 'app' | 'table'>, deps: BackfillDeps = {}): Promise<TableJob | null> {
    return seamsOf(deps).jobs.latest(ctx.app.id, ctx.table.id, JOB_KIND);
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
    const table = opts.rules ? tableWithRules(ctx.table, opts.rules, opts.destination) : ctx.table;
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
                detailsWouldChange += await pageDetails(ctx, page.details, deps, true);
                return true;
            },
        });
        return { dryRun: true, rows: progress.done, wouldChange, sample, errors: progress.errors, total: await countRows(ctx.app, opts.stored ?? ctx.table, deps), detailsWouldChange };
    } finally {
        run.close();
    }
}
