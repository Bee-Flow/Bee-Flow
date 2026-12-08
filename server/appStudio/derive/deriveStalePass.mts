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
 * SKIPPED, the mark kept: a table with a job running (the job store answers busy), and a table
 * whose last job after the mark failed or was interrupted less than STUDIO_DERIVE_STALE_RETRY_MS
 * ago (default an hour): a job that keeps failing is not started again on every pass.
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

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };

export type StalePassDeps = {
    jobs?: {
        listStale(limit: number): Promise<StaleMark[]>;
        clearStale(appId: string, tableId: string, upTo: string | null): Promise<void>;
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

/** True when the table's last job came after the mark and failed not long ago: wait before trying again. */
function backingOff(job: TableJob | null, mark: StaleMark, now: number): boolean {
    if (!job || job.status === 'done' || job.status === 'running') return job?.status === 'running';
    const ended = Date.parse(job.endedAt || job.startedAt || '');
    const marked = Date.parse(mark.markedAt || '');
    if (!Number.isFinite(ended) || (Number.isFinite(marked) && ended < marked)) return false;
    return now - ended < envInt('STUDIO_DERIVE_STALE_RETRY_MS', DEFAULT_RETRY_MS, { min: 0 });
}

type Outcome = 'started' | 'skipped' | 'dropped';

async function settle(mark: StaleMark, s: Required<StalePassDeps>): Promise<Outcome> {
    const app = await s.getApp(mark.appId);
    const model = app ? await s.getModel(app) : null;
    const table = findTable(model, mark.tableId);
    if (!app || !model || !table || !s.hasRules(table)) return 'dropped';
    if (backingOff(await s.jobs.latest(mark.appId, mark.tableId, 'derive'), mark, s.now())) return 'skipped';
    try {
        const { finished } = await s.start({ app, model, table });
        // The job reports its own outcome (its row); the pass does not wait for it.
        finished.catch(() => {});
        return 'started';
    } catch (e) {
        const status = Number((e as { status?: unknown })?.status) || 0;
        if (status === 409 && (e as { code?: unknown })?.code === 'derive_busy') return 'skipped';
        if (status >= 400 && status < 500) return 'dropped';
        throw e;
    }
}

/** One pass over the oldest marks (see the header). */
export async function staleDerivePass(deps: StalePassDeps = {}): Promise<StalePassResult> {
    const s = seamsOf(deps);
    const marks = await s.jobs.listStale(envInt('STUDIO_DERIVE_STALE_TABLES_PER_PASS', DEFAULT_TABLES_PER_PASS, { min: 1 }));
    const out: StalePassResult = { marks: marks.length, started: 0, skipped: 0, dropped: 0 };
    for (const mark of marks) {
        let outcome: Outcome;
        try {
            outcome = await settle(mark, s);
        } catch (e) {
            // The store's words can quote a value: only the kind of failure is logged.
            const failure = e as { code?: unknown; status?: unknown } | null;
            log.warn(`[derive] the stale table ${mark.appId}/${mark.tableId} could not be started (${String(failure?.code || failure?.status || 'error')})`);
            outcome = 'skipped';
        }
        if (outcome === 'dropped') await s.jobs.clearStale(mark.appId, mark.tableId, null);
        out[outcome] += 1;
    }
    return out;
}
