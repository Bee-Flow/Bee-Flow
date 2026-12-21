/**
 * The check before publication as a job of the data job queue (warehouse/jobKinds.mts): kind
 * `golive` in the lane `golive`, run by the worker (jobs/studioAppDataJobs.mts) on its own slots
 * (STUDIO_APP_GOLIVE_WORKERS per process), outside the warehouse's caps per app and per
 * organisation and outside its switch, and not in the Sources tab's runs.
 *
 * The queued job carries plain data only (who asked, the fingerprint of the draft it is for, how
 * many tests); the worker reads the app again, gathers the check as the publication does
 * (gate.mts), and runs the full round (report.mts runClaimedRound) in the app's test twin. A draft
 * that changed between the queueing and the claim gets no round from this job: its waiting
 * publication hears the round ended (it asks again, for the draft as it is now).
 *
 * Requiring this module registers the kind; the worker's pass requires it at start
 * (boot/startupJobs.js), and with it the twin's entries in the erase register (./twin.mts).
 */

import { createRequire } from 'node:module';
import { registerJobKind } from '../warehouse/jobKinds.mts';
import type { JobAnswer, JobRunContext } from '../warehouse/jobKinds.mts';
import type { ClaimedJob } from '../../stores/studioAppData/dataJobQueue.mts';
import { ROUND_KIND, runClaimedRound } from './report.mts';
import type { ClaimedRoundPort } from './report.mts';
import { dropIdleTwins } from './twin.mts';
import type { Scope } from './release.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Gate = typeof import('./gate.mts');
type App = import('./gate.mts').GateApp & { definition?: unknown };

export type GoLiveJobDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canonicalize: (def: unknown) => unknown;
    gate: () => Gate;
    progress: (jobId: string, claimToken: string, done: number, total: number) => Promise<boolean>;
    /** A twin nobody tested with for a while goes (./twin.mts), once in a while. */
    sweepTwins: () => Promise<unknown>;
    runRound: typeof runClaimedRound;
};

function defaultDeps(): GoLiveJobDeps {
    return {
        getApp: (appId) => (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<App | null> }).getStudioApp(appId),
        canonicalize: (def) => (nodeRequire('../canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: unknown } }).canonicalizeAppDefinition(def).def,
        gate: () => nodeRequire('./gate.mts') as Gate,
        progress: (jobId, token, done, total) => (nodeRequire('../../stores/studioAppData/tableJobs.mts') as typeof import('../../stores/studioAppData/tableJobs.mts')).tableJobStore().progress(jobId, token, done, total),
        sweepTwins: () => dropIdleTwins(),
        runRound: runClaimedRound,
    };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A queued audience is a proposal. A change of owner membership or a group moving to another
 * organisation must retire the job before the round, or its report if it happened during the round. */
async function sameAudience(app: App, scope?: Scope) {
    if (!scope) return true;
    const { publicationAudience } = nodeRequire('../appAudience') as typeof import('../appAudience.js');
    const current = await publicationAudience(app, { sharedGroups: scope.sharedGroups });
    return !('refusal' in current) && current.effectiveOrg === scope.organizationId;
}

/** Run one claimed check; see the header. */
export async function runGoLiveJob(job: ClaimedJob, ctx: JobRunContext, deps: GoLiveJobDeps = defaultDeps()): Promise<JobAnswer> {
    const payload: Obj = job.payload ?? {};
    const app = await deps.getApp(job.appId);
    if (!app) return { status: 'cancelled', errorCode: 'app_gone', error: 'The app is gone.' };
    const actorId = text(payload.actorId) || app.userId;
    // A first publication or a new audience may check a different policy from the saved one.
    const scope = payload.scope as Scope | undefined;
    const audience = { organizationId: text(scope?.organizationId) || null, sharedGroups: scope?.sharedGroups };
    // The idle twins go first: nothing between the check of the draft and the round.
    await deps.sweepTwins().catch(() => {});
    const gate = deps.gate();
    const gateDeps = gate.defaultGateDeps();
    const fingerprintNow = async (): Promise<string | null> => {
        const now = await deps.getApp(job.appId);
        if (!now || now.userId !== app.userId || !await sameAudience(now, scope)) return null;
        return (await gate.gather({ app: now, def: deps.canonicalize(now.definition), actorId, ...audience }, gateDeps)).fingerprint;
    };
    const c = await gate.gather({ app, def: deps.canonicalize(app.definition), actorId, ...audience }, gateDeps);
    // The round reads the app again: its report is kept only when the app is still what was checked.
    const req = gate.roundRequest(c, actorId, gateDeps, { stillCurrent: async () => (await fingerprintNow()) === c.fingerprint });
    if (c.fingerprint !== text(payload.fingerprint) || !await sameAudience(app, scope)) {
        await req.onLost?.();
        return { status: 'cancelled', errorCode: 'draft_changed', error: 'The app changed before its check ran; a check of the app as it is now runs when it is asked for.' };
    }
    const port: ClaimedRoundPort = {
        beat: (counts) => ctx.beat(counts),
        progress: (done, total) => deps.progress(job.jobId, job.claimToken, done, total),
    };
    const end = await deps.runRound(job.jobId, req, port);
    if ('lost' in end) return { lost: true };
    return { status: end.status, rowsIn: end.rowsIn, rejected: end.rejected, error: end.error, errorCode: end.status === 'failed' ? 'round_failed' : null };
}

registerJobKind({ kind: ROUND_KIND, lane: 'golive', owner: 'the check before publication (goLive/)', needsWarehouse: false, run: (job, ctx) => runGoLiveJob(job, ctx) });

/** The worker's pass (warehouse/dataJobs.mts), with this kind registered: what boot hands the worker. */
export function dataJobsPass(): import('../warehouse/dataJobs.mts').DataJobsPass {
    return (nodeRequire('../warehouse/dataJobs.mts') as typeof import('../warehouse/dataJobs.mts')).makeDataJobsPass();
}
