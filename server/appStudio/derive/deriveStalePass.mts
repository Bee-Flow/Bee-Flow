/**
 * The stale pass: tables whose derived values may be behind get their rules run over them again.
 *
 * A write that could not derive its rows (a code rule that got no sandbox slot in time, rules that
 * could not be opened, a write too deeply nested, a filter-mode write on a linked table, a details
 * table that refused its row) marks the table stale (deriveSync.mts markTableStale, one mark per
 * table in studio_app_derive_stale). Each pass takes the oldest marks and starts a backfill job
 * over each table (deriveBackfill.mts startBackfill); a job that finishes clears the marks made
 * before it started, so a write during the job keeps its mark for the next pass.
 *
 * SKIPPED, the mark kept and waiting (the job store's deferStale: the list leaves it out until
 * then, so the marks behind it get their turn): a table with a job running (the job store answers
 * busy) waits BUSY_WAIT_MS; a table whose last job after the mark failed or was interrupted less
 * than STUDIO_DERIVE_STALE_RETRY_MS ago (default an hour) waits out the rest of that time; a start
 * that failed (logged) waits the whole of it. A job that keeps failing is not started, nor logged,
 * on every pass.
 * DROPPED: the mark of an app, table or rule set that is gone, and of rules the job refuses.
 *
 * At most STUDIO_DERIVE_STALE_TABLES_PER_PASS tables per pass (default 5). The jobs run on in the
 * background; the pass does not wait for them. jobs/studioAppDeriveStale.js runs the pass.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { DeriveTable } from './deriveShape.mts';
import type { StaleMark, TableJob } from '../../stores/studioAppData/tableJobs.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { warn: (msg: string, meta?: Record<string, unknown>) => void };

export const DEFAULT_TABLES_PER_PASS = 5;
export const DEFAULT_RETRY_MS = 60 * 60 * 1000;
/** How long the mark of a table with a job running waits before the pass looks at it again. */
export const BUSY_WAIT_MS = 2 * 60 * 1000;

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };

export type StalePassDeps = {
    jobs?: {
        listStale(limit: number): Promise<StaleMark[]>;
        clearStale(appId: string, tableId: string, afterJob: string | null): Promise<void>;
        deferStale(appId: string, tableId: string, ms: number): Promise<void>;
        latest(appId: string, tableId: string, kind: string): Promise<TableJob | null>;
    };
    getApp?: (id: string) => Promise<App | null>;
    getModel?: (app: App) => Promise<Model | null>;
    start?: (ctx: { app: App; model: Model; table: DeriveTable }) => Promise<{ finished: Promise<void> }>;
    hasRules?: (table: DeriveTable) => boolean;
    now?: () => number;
};

export type StalePassResult = { marks: number; started: number; skipped: number; dropped: number };

function seamsOf(deps: StalePassDeps): Required<StalePassDeps> {
    const backfill = () => nodeRequire('./deriveBackfill.mts') as typeof import('./deriveBackfill.mts');
    return {
        jobs: deps.jobs || (nodeRequire('../../stores/studioAppData/tableJobs.mts') as typeof import('../../stores/studioAppData/tableJobs.mts')).tableJobStore(),
        getApp: deps.getApp || ((id) => nodeRequire('../../stores/studioAppStore.js').getStudioApp(id)),
        getModel: deps.getModel || (async (app) => (await nodeRequire('../../stores/studioAppDataStore.js').getDataModel(app.id, app.userId))?.model || null),
        start: deps.start || ((ctx) => backfill().startBackfill(ctx as never)),
        hasRules: deps.hasRules || ((table) => (nodeRequire('./deriveShape.mts') as typeof import('./deriveShape.mts')).ruleSetsOf(table).length > 0),
        now: deps.now || Date.now,
    };
}

const findTable = (model: Model | null, id: string): DeriveTable | null =>
    ((model?.tables || []) as DeriveTable[]).find((t) => t && t.id === id) || null;

const retryMs = (): number => envInt('STUDIO_DERIVE_STALE_RETRY_MS', DEFAULT_RETRY_MS, { min: 0 });

/**
 * How long to wait before trying the table again (0: try now): a job running, or a last job that
 * came after the mark and failed not long ago.
 */
function waitFor(job: TableJob | null, mark: StaleMark, now: number): number {
    if (!job || job.status === 'done') return 0;
    if (job.status === 'running') return BUSY_WAIT_MS;
    const ended = Date.parse(job.endedAt || job.startedAt || '');
    const marked = Date.parse(mark.markedAt || '');
    if (!Number.isFinite(ended) || (Number.isFinite(marked) && ended < marked)) return 0;
    return Math.max(0, retryMs() - (now - ended));
}

type Outcome = 'started' | 'skipped' | 'dropped';
type Settled = { outcome: Outcome; waitMs?: number };

async function settle(mark: StaleMark, s: Required<StalePassDeps>): Promise<Settled> {
    const app = await s.getApp(mark.appId);
    const model = app ? await s.getModel(app) : null;
    const table = findTable(model, mark.tableId);
    if (!app || !model || !table || !s.hasRules(table)) return { outcome: 'dropped' };
    const waitMs = waitFor(await s.jobs.latest(mark.appId, mark.tableId, 'derive'), mark, s.now());
    if (waitMs > 0) return { outcome: 'skipped', waitMs };
    try {
        const { finished } = await s.start({ app, model, table });
        // The job reports its own outcome (its row); the pass does not wait for it.
        finished.catch(() => {});
        return { outcome: 'started' };
    } catch (e) {
        const status = Number((e as { status?: unknown })?.status) || 0;
        if (status === 409 && (e as { code?: unknown })?.code === 'derive_busy') return { outcome: 'skipped', waitMs: BUSY_WAIT_MS };
        if (status >= 400 && status < 500) return { outcome: 'dropped' };
        throw e;
    }
}

/** One pass over the oldest marks (see the header). */
export async function staleDerivePass(deps: StalePassDeps = {}): Promise<StalePassResult> {
    const s = seamsOf(deps);
    const marks = await s.jobs.listStale(envInt('STUDIO_DERIVE_STALE_TABLES_PER_PASS', DEFAULT_TABLES_PER_PASS, { min: 1 }));
    const out: StalePassResult = { marks: marks.length, started: 0, skipped: 0, dropped: 0 };
    for (const mark of marks) {
        let settled: Settled;
        try {
            settled = await settle(mark, s);
        } catch (e) {
            // The store's words can quote a value: only the kind of failure is logged.
            const failure = e as { code?: unknown; status?: unknown } | null;
            log.warn(`[derive] the stale table ${mark.appId}/${mark.tableId} could not be started (${String(failure?.code || failure?.status || 'error')})`);
            settled = { outcome: 'skipped', waitMs: retryMs() };
        }
        if (settled.outcome === 'dropped') await s.jobs.clearStale(mark.appId, mark.tableId, null);
        if (settled.outcome === 'skipped' && settled.waitMs) await s.jobs.deferStale(mark.appId, mark.tableId, settled.waitMs);
        out[settled.outcome] += 1;
    }
    return out;
}
