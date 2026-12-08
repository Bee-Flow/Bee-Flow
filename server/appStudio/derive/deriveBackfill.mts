/**
 * The derive rules of a table over the rows it ALREADY holds: the backfill job (rules were added
 * or changed after the rows came in), and its dry run.
 *
 * THE JOB reads the table a page at a time by row id (PAGE_ROWS rows, a keyset: no offset that
 * gets slower as it goes), runs the compiled rules over the page, and writes only the rows whose
 * derived fields differ from what is stored: one guarded UPDATE per changed row
 * (actionExecutor/upsertByKey.mts compileGuardedUpdate: nothing is written when the stored value
 * is the same after all), the page's updates as ONE batch, which the engine runs in one
 * transaction. Only the rules' target fields are written. No record trigger fires, as for an
 * import. After a page that changed something the table's data version goes up.
 *
 * ONE JOB PER TABLE, with its progress in studio_app_table_jobs (stores/studioAppData/tableJobs.mts):
 * a second start is refused (409 derive_busy), the job writes its row after every page and at
 * least every HEARTBEAT_SECONDS, and a job the server stopped shows as interrupted. Running it
 * again finishes the rest: a row that already has its values is not written again.
 *
 * Not all or nothing: a page that was written stays written when a later one fails. Rows a link
 * rule added to another table stay too. A rule that could not run over a whole page (the sandbox
 * had no slot or refused the batch, the linked table refused new rows) leaves that page's stored
 * values of its targets alone and stops the job as failed; running it again does the rest.
 *
 * THE DRY RUN does the same reading and comparing and writes nothing: how many rows would change,
 * with the first few as before/after. It looks at no more than STUDIO_DERIVE_DRY_RUN_ROWS rows
 * (default 100,000, 0 = no limit), so it stays an answer to wait for.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { hasDerive, openDerive, type DeriveSession, type DeriveSessionOpts } from './deriveSession.mts';
import { countRows, readPage, storedFields, type RowsDeps } from './deriveRows.mts';
import type { DeriveField, DeriveRule, DeriveTable, Obj } from './deriveShape.mts';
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

export type Diff = { id: string; before: Obj; after: Obj };
type Sweep = {
    ctx: Ctx;
    session: DeriveSession;
    deps: BackfillDeps;
    /** The rows to look at, at most (0 = all). */
    maxRows: number;
    /**
     * A page was handled: the changed rows of it, the totals so far, and the rules that could not
     * run over the page as a whole (their targets were left as stored). False stops the sweep.
     */
    onPage: (diffs: Diff[], progress: JobProgress, failedRules: string[]) => Promise<boolean>;
};

/** Page through the table and hand every page's changed rows to `onPage`. */
async function sweep(s: Sweep): Promise<JobProgress> {
    const { table, app } = s.ctx;
    const targets = s.session.targets;
    const columns: DeriveField[] = storedFields(table, [...s.session.sources, ...targets]);
    const fieldMap = new Map((table.fields || []).map((field) => [field.key, field]));
    const progress: JobProgress = { done: 0, changed: 0, errors: 0 };
    let after: string | null = null;
    for (;;) {
        const limit = s.maxRows > 0 ? Math.min(PAGE_ROWS, s.maxRows - progress.done) : PAGE_ROWS;
        if (limit <= 0) break;
        const page: Obj[] = await readPage(app, table, columns, { after, limit }, s.deps);
        if (!page.length) break;
        const out = await s.session.apply(page);
        const diffs: Diff[] = [];
        page.forEach((stored, i) => {
            const next = pick(out.rows[i], targets);
            if (!upsert().sameRow(stored, next, fieldMap, [])) diffs.push({ id: String(stored.id), before: pick(stored, targets), after: next });
        });
        progress.done += page.length;
        progress.errors += out.errors;
        after = String(page[page.length - 1].id);
        if (!(await s.onPage(diffs, progress, out.failedRules)) || page.length < limit) break;
    }
    return progress;
}

/** Write the changed rows of one page as one batch; answers how many really changed. */
async function writePage(ctx: Ctx, diffs: Diff[], seams: Seams): Promise<number> {
    const dialect = seams.dialect();
    const statements = diffs.map((diff) => upsert().compileGuardedUpdate(ctx.table as never, diff.id, diff.after, dialect)).filter((st): st is Statement => st !== null);
    if (!statements.length) return 0;
    const results = await seams.batch(ctx.app.userId, ctx.app.id, statements);
    let changed = 0;
    statements.forEach((_s, i) => { if (changesAt(results, i) > 0) changed += 1; });
    if (changed) await seams.bumpVersion(ctx.app, ctx.table.key);
    return changed;
}

function assertRules(table: DeriveTable, rules?: DeriveRule[]): void {
    if (!(rules ? rules.length : hasDerive(table))) throw new HttpError(409, 'no_derive_rules', 'This table has no rules to run.');
}

/** The job itself, from its first page to its outcome. Never throws: a failure is the job's outcome. */
async function runJob(jobId: string, ctx: Ctx, session: DeriveSession, run: { deps: BackfillDeps; seams: Seams }): Promise<void> {
    const { deps, seams } = run;
    const progress: JobProgress = { done: 0, changed: 0, errors: 0 };
    let alive = true;
    // A page inside a slow code rule still says the job is alive.
    const timer = setInterval(() => { seams.jobs.beat(jobId, progress).then((ok) => { alive = alive && ok; }, () => {}); }, seams.heartbeatMs);
    timer.unref();
    try {
        await sweep({
            ctx, session, deps, maxRows: 0,
            onPage: async (diffs, p, failedRules) => {
                progress.changed += await writePage(ctx, diffs, seams);
                progress.done = p.done;
                progress.errors = p.errors;
                alive = (await seams.jobs.beat(jobId, progress)) && alive;
                // A rule that could not run over a whole page (no sandbox slot, a linked table that is full) stops the job.
                if (failedRules.length) throw new Error(`rules ${failedRules.join(', ')} could not run over a page`);
                return alive;
            },
        });
        if (alive) await seams.jobs.finish(jobId, 'done', progress);
    } catch (e) {
        log.warn(`[derive] job ${jobId} over ${ctx.app.id}/${ctx.table.id} failed: ${String((e as Error)?.message || e).slice(0, 200)}`);
        await seams.jobs.finish(jobId, 'failed', progress, FAILED).catch(() => {});
    } finally {
        clearInterval(timer);
        session.close();
    }
}

/**
 * Start the table's rules over its rows. Answers at once with the job; `finished` settles when
 * the job is over (a test awaits it). Throws 409 derive_busy when a job for the table is running.
 */
export async function startBackfill(ctx: Ctx, deps: BackfillDeps = {}): Promise<{ jobId: string; status: 'running'; finished: Promise<void> }> {
    assertRules(ctx.table);
    const seams = seamsOf(deps);
    const session = openDerive(ctx, { deps: deps.session });
    let jobId: string | null = null;
    try {
        jobId = await seams.jobs.start(ctx.app.id, ctx.table.id, JOB_KIND, await countRows(ctx.app, ctx.table, deps));
    } finally {
        if (jobId === null) session.close();
    }
    if (jobId === null) throw new HttpError(409, 'derive_busy', 'The rules are already running over this table. Wait until that run is done.');
    return { jobId, status: 'running', finished: runJob(jobId, ctx, session, { deps, seams }) };
}

/** The newest job over the table, or null. */
export async function backfillStatus(ctx: Pick<Ctx, 'app' | 'table'>, deps: BackfillDeps = {}): Promise<TableJob | null> {
    return seamsOf(deps).jobs.latest(ctx.app.id, ctx.table.id, JOB_KIND);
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
};

/** What a run would change, without writing: `rules` instead of the table's own tries unsaved rules. */
export async function dryRunBackfill(ctx: Ctx, opts: { sample?: number; rules?: DeriveRule[] } = {}, deps: BackfillDeps = {}): Promise<DryRun> {
    assertRules(ctx.table, opts.rules);
    const keep = Math.min(MAX_SAMPLE, Math.max(0, Math.floor(opts.sample ?? DEFAULT_SAMPLE)));
    const session = openDerive(ctx, { rules: opts.rules, dryRun: true, codeSlotWaitMs: INTERACTIVE_SLOT_WAIT_MS, deps: deps.session });
    const sample: Diff[] = [];
    let wouldChange = 0;
    try {
        const progress = await sweep({
            ctx, session, deps, maxRows: envInt('STUDIO_DERIVE_DRY_RUN_ROWS', DEFAULT_DRY_RUN_ROWS, { min: 0 }),
            onPage: async (diffs) => {
                wouldChange += diffs.length;
                for (const diff of diffs) if (sample.length < keep) sample.push(diff);
                return true;
            },
        });
        return { dryRun: true, rows: progress.done, wouldChange, sample, errors: progress.errors, total: await countRows(ctx.app, ctx.table, deps) };
    } finally {
        session.close();
    }
}
