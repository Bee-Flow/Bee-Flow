/**
 * The data job pass: what the worker (jobs/studioAppDataJobs.mts) claims from the queue and how a
 * claimed job runs. The worker owns the clock, the lock and the slots; this module owns every
 * decision, so jobs/ never requires the feature.
 *
 * EACH CLAIM ASKS AGAIN, read fresh, never from the queued row:
 *   - the kind is registered (jobKinds.mts); an unknown kind stays queued for a release that has it
 *   - write and preview lanes: the warehouse is available to the organisation (the switch
 *     STUDIO_WH_ENABLED and, for a zero-knowledge organisation, the accepted declaration:
 *     warehouseSwitch.mts). The golive lane is outside the switch.
 *   - the app exists, its owner's account is active and has App Studio (the rules 2 and 3 of an
 *     unattended run, triggers/unattendedIdentity.mts): a load runs as the owner
 *   - the app's data is on Postgres (the layers are Postgres only)
 *   - a load: its source is confirmed by the CURRENT owner and not paused (sourceState.mts)
 *   - the caps: STUDIO_WH_JOBS_PER_APP running write jobs per app, STUDIO_WH_PREVIEW_JOBS_PER_APP
 *     preview jobs per app, STUDIO_WH_JOBS_PER_ORG write and preview jobs per organisation. The
 *     golive lane counts in none of them; its own index lets one run per app.
 * A job that may not run now waits a minute with the reason as its error code (the run log shows
 * it), and is asked again then.
 *
 * THE SWEEP (once per tick, before claiming): claimed jobs silent for STALE_SECONDS go back to
 * the queue and go on from their checkpoint; runs past STUDIO_WH_MAX_RUN_MS or claimed
 * STUDIO_WH_MAX_ATTEMPTS times fail; the schedules of confirmed sources queue their loads; the run
 * log past STUDIO_WH_RUN_RETENTION_DAYS is pruned.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

import type { ClaimedJob, DataJobQueue, Lane } from '../../stores/studioAppData/dataJobQueue.mts';
import { STALE_SECONDS } from '../../stores/studioAppData/tableJobs.mts';
import { minPollSeconds } from './freshness.mts';
import { jobKind, type JobAnswer, type JobKind } from './jobKinds.mts';
import { sourceBlock, type SourceStates } from './sourceState.mts';
import { warehouseAvailability, type Availability } from './warehouseSwitch.mts';
import './loadRun.mts';
import './refreshRun.mts';
// The kinds registered outside the warehouse load with the worker's pass, not with their first use.
import '../measureCalendar.mts';
// The comparison of a changed recipe with the live table, before the swap (goLive/recipeReconcile.mts).
import '../goLive/recipeReconcile.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const WAIT_MS = 60_000;
const SCAN = 50;

export function dataJobLimits() {
    return {
        jobsPerApp: envInt('STUDIO_WH_JOBS_PER_APP', 2, { min: 0 }),
        previewJobsPerApp: envInt('STUDIO_WH_PREVIEW_JOBS_PER_APP', 2, { min: 0 }),
        jobsPerOrg: envInt('STUDIO_WH_JOBS_PER_ORG', 4, { min: 0 }),
        maxRunMs: envInt('STUDIO_WH_MAX_RUN_MS', 6 * 60 * 60 * 1000, { min: 0 }),
        maxAttempts: envInt('STUDIO_WH_MAX_ATTEMPTS', 5, { min: 0 }),
        retentionDays: envInt('STUDIO_WH_RUN_RETENTION_DAYS', 90, { min: 0 }),
    };
}

type AppRow = { id: string; userId: string; organizationId?: string | null };

export interface PassDeps {
    queue: Pick<DataJobQueue, 'due' | 'runningCounts' | 'claim' | 'beat' | 'finish' | 'requeue' | 'defer' | 'takeOverStale' | 'failOverdue' | 'prune' | 'enqueue'>;
    states: Pick<SourceStates, 'statesOf' | 'runnable' | 'markQueued' | 'syncSchedules'>;
    availability: (orgId: string | null) => Promise<Availability>;
    getApp: (appId: string) => Promise<AppRow | null>;
    /** Rules 2 and 3 of an unattended run: the owner's account is active and has App Studio; null when so, else a code. */
    ownerRefusal: (app: AppRow) => Promise<string | null>;
    appEngine: (appId: string) => Promise<string | null>;
    getModel: (app: AppRow) => Promise<Obj | null>;
    kind: (kind: string) => JobKind | null;
    staleSeconds: number;
    /** The freshness goals of the tables, asked every sweep and run at most once a minute (freshnessPass.mts). */
    freshness?: () => Promise<unknown>;
}

export function realPassDeps(): PassDeps {
    const readers = () => (nodeRequire('../triggers/unattendedIdentity.mts') as typeof import('../triggers/unattendedIdentity.mts')).unattendedReaders();
    return {
        queue: (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue(),
        states: (nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts')).sourceStates(),
        availability: (orgId) => warehouseAvailability(orgId),
        getApp: async (appId) => {
            const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<AppRow | null> }).getStudioApp(appId);
            return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null } : null;
        },
        ownerRefusal: async (app) => {
            const r = readers();
            const owner = await r.getUser(app.userId);
            if (!owner || !r.isActiveAccount(owner)) return 'owner_inactive';
            return (await r.hasAppStudio({ userId: app.userId, orgId: app.organizationId || null })) ? null : 'capability_off';
        },
        appEngine: async (appId) => ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(appId))?.engine ?? null),
        getModel: async (app) => (await (nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> }).getDataModel(app.id, app.userId))?.model ?? null,
        kind: jobKind,
        staleSeconds: STALE_SECONDS,
        freshness: () => (nodeRequire('./freshnessPass.mts') as typeof import('./freshnessPass.mts')).maybeFreshnessPass(),
    };
}

/** Free worker slots: `data` for the write and preview lanes together, `golive` for the go-live lane. */
export type Slots = { data: number; golive: number };
const poolOf = (lane: Lane): keyof Slots => (lane === 'golive' ? 'golive' : 'data');
export type RunningJob = { job: ClaimedJob; done: Promise<void> };

/** Why a queued job may not be claimed now, or null when it may (the list in the header, without the caps). */
async function waitReason(job: ClaimedJob, kind: JobKind, deps: PassDeps, seen: Map<string, Promise<Availability>>): Promise<string | null> {
    if (kind.needsWarehouse && job.lane !== 'golive') {
        const key = job.orgId || '';
        if (!seen.has(key)) seen.set(key, deps.availability(job.orgId));
        const avail = await seen.get(key) as Availability;
        if (!avail.ok) return avail.code;
    }
    const app = await deps.getApp(job.appId);
    if (!app) return 'app_gone';
    const owner = await deps.ownerRefusal(app);
    if (owner) return owner;
    if (kind.needsWarehouse && (await deps.appEngine(job.appId)) !== 'pg') return 'engine_pg_required';
    if (job.kind === 'load') {
        const states = await deps.states.statesOf(job.appId);
        const block = sourceBlock(states.get(String(job.sourceId)), app.userId);
        if (block === 'unconfirmed') return 'awaiting_confirmation';
        if (block === 'paused') return 'source_paused';
    }
    return null;
}

/** Whether the caps leave room for this job, given what runs. */
function capsAllow(job: ClaimedJob, running: Awaited<ReturnType<DataJobQueue['runningCounts']>>): boolean {
    if (job.lane === 'golive') return true;
    const limits = dataJobLimits();
    const app = running.byApp.get(job.appId) || { write: 0, preview: 0, golive: 0 };
    const appCap = job.lane === 'preview' ? limits.previewJobsPerApp : limits.jobsPerApp;
    if (appCap > 0 && app[job.lane] >= appCap) return false;
    const org = job.orgId ? running.byOrg.get(job.orgId) || 0 : 0;
    return !(job.orgId && limits.jobsPerOrg > 0 && org >= limits.jobsPerOrg);
}

function countRunning(job: ClaimedJob, running: Awaited<ReturnType<DataJobQueue['runningCounts']>>): void {
    if (job.lane === 'golive') return;
    const app = running.byApp.get(job.appId) || { write: 0, preview: 0, golive: 0 };
    app[job.lane] += 1;
    running.byApp.set(job.appId, app);
    if (job.orgId) running.byOrg.set(job.orgId, (running.byOrg.get(job.orgId) || 0) + 1);
}

/** The load of source `c` is due: it has a schedule, and its last load was queued that long ago. */
function scheduleDue(c: Obj | undefined, lastQueuedAt: string | null | undefined): c is Obj {
    const every = c && isObject(c.load) && isObject((c.load as Obj).schedule) ? Number(((c.load as Obj).schedule as Obj).everyMinutes) : 0;
    if (!c || !(every > 0)) return false;
    const last = lastQueuedAt ? Date.parse(lastQueuedAt) : 0;
    // The operator's floor (STUDIO_WH_MIN_POLL_SECONDS) holds however short a source asks.
    return Date.now() - last >= Math.max(every * 60, minPollSeconds()) * 1000;
}

/**
 * The schedules of confirmed sources queue their loads when due; answers how many. The database
 * lists only the due sources (sourceState.mts `runnable`), so a model is read only for an app with
 * a load to queue; a row whose schedule no longer matches the model is corrected from it.
 */
async function queueScheduled(deps: PassDeps): Promise<number> {
    const rows = await deps.states.runnable();
    const byApp = new Map<string, typeof rows>();
    for (const r of rows) byApp.set(r.appId, [...(byApp.get(r.appId) || []), r]);
    let queued = 0;
    const availability = new Map<string, Promise<Availability>>();
    for (const [appId, sources] of byApp) {
        const orgKey = sources[0].orgId || '';
        if (!availability.has(orgKey)) availability.set(orgKey, deps.availability(sources[0].orgId));
        if (!(await availability.get(orgKey) as Availability).ok) continue;
        const model = await deps.getModel({ id: appId, userId: sources[0].ownerId, organizationId: sources[0].orgId });
        const conns = isObject(model) && Array.isArray(model.connectors) ? model.connectors as unknown[] : [];
        let stale = false;
        for (const s of sources) {
            const c = conns.find((x): x is Obj => isObject(x) && x.id === s.state.sourceId && isObject(x.load));
            if (!scheduleDue(c, s.state.lastQueuedAt)) { stale = true; continue; }
            await deps.queue.enqueue({ appId, orgId: s.orgId, tableId: String((c.load as Obj).target), kind: 'load', lane: 'write', sourceId: s.state.sourceId, trigger: 'schedule' });
            await deps.states.markQueued(appId, s.state.sourceId);
            queued++;
        }
        if (stale) await deps.states.syncSchedules(appId, model);
    }
    return queued;
}

export function makeDataJobsPass(deps: PassDeps = realPassDeps()) {
    /** Claim up to the free `slots` (write and preview share theirs); answers what was claimed. */
    async function claim(slots: Slots): Promise<ClaimedJob[]> {
        const lanes = (['write', 'preview', 'golive'] as Lane[]).filter((l) => slots[poolOf(l)] > 0);
        if (!lanes.length) return [];
        const due = await deps.queue.due(lanes, SCAN);
        const running = await deps.queue.runningCounts();
        const left: Slots = { ...slots };
        const seen = new Map<string, Promise<Availability>>();
        const claimed: ClaimedJob[] = [];
        for (const job of due) {
            if (left[poolOf(job.lane)] <= 0) continue;
            const kind = deps.kind(job.kind);
            if (!kind) continue;
            if (!capsAllow(job, running)) continue;
            const reason = await waitReason(job, kind, deps, seen);
            if (reason) { await deps.queue.defer(job.jobId, WAIT_MS, reason); continue; }
            const got = await deps.queue.claim(job.jobId, randomUUID());
            if (!got) continue;
            claimed.push(got);
            countRunning(got, running);
            left[poolOf(got.lane)] -= 1;
        }
        return claimed;
    }

    /** Run a claimed job to its outcome; it beats while it runs and goes back to the queue when the server stops. */
    async function run(job: ClaimedJob, stopping: () => boolean): Promise<void> {
        const kind = deps.kind(job.kind);
        let last = job.counts;
        const beat = async (counts: Partial<typeof last> = last) => {
            last = { ...last, ...counts };
            return deps.queue.beat(job.jobId, job.claimToken, last);
        };
        const timer = setInterval(() => { beat().catch(() => undefined); }, Math.max(1000, Math.floor(deps.staleSeconds * 1000 / 6)));
        timer.unref?.();
        let answer: JobAnswer;
        try {
            answer = kind ? await kind.run(job, { beat, stopping }) : { status: 'failed', errorCode: 'kind_unknown', error: 'This kind of job is not known here.' };
        } catch (e) {
            (nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void }).warn(`[warehouse] job ${job.jobId} (${job.kind}) failed: ${(e as Error)?.message}`);
            answer = { status: 'failed', errorCode: 'job_failed', error: 'The job failed.' };
        } finally {
            clearInterval(timer);
        }
        if ('lost' in answer) return;
        if ('requeue' in answer) {
            await deps.queue.requeue(job.jobId, job.claimToken, { delayMs: answer.delayMs ?? 0, errorCode: answer.errorCode ?? null, error: answer.error ?? null });
            return;
        }
        await deps.queue.finish(job.jobId, job.claimToken, answer);
    }

    /** The sweep in the header; answers what it did. */
    async function sweep(): Promise<{ takenOver: number; failed: number; scheduled: number; pruned: number }> {
        const limits = dataJobLimits();
        const takenOver = await deps.queue.takeOverStale(deps.staleSeconds);
        const failed = await deps.queue.failOverdue(limits.maxRunMs, limits.maxAttempts);
        const scheduled = await queueScheduled(deps);
        const pruned = await deps.queue.prune(limits.retentionDays);
        // The freshness goals of the tables (at most once a minute): a change of state is one notice.
        await deps.freshness?.();
        return { takenOver, failed, scheduled, pruned };
    }

    return { claim, run, sweep };
}

export type DataJobsPass = ReturnType<typeof makeDataJobsPass>;
