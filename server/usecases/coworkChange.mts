/**
 * A change its owner asks for (routes/coworkProposalRoutes.js): worked out on a copy of the approved plan, judged, tested
 * and replayed like every proposal (./coworkProposals.mts), and offered for approval. It is a job that outlives the
 * request (./coworkPlanJob.mts), one at a time with the making of the steps; why it is not offered is said in words.
 */

import { createRequire } from 'node:module';
import { jobDone, jobViewOf, startJob, type JobDeps, type PlanJobView } from './coworkPlanJob.mts';
import { additionOf, type ChangeEdit } from './coworkChangeWords.mts';
import { propose, proposalDeps, proposalsOf, type Item, type ProposalDeps, type ProposalRequest, type ProposalView, type ProposeOutcome } from './coworkProposals.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

const NO_CHANGE: Readonly<Partial<Record<ProposeOutcome, readonly [string, string]>>> = {
    unchanged: ['cowork_change_same', 'With this change the steps stay as they are. Say what should be different, or change it under Settings.'],
    open_exists: ['cowork_open_change', 'A change is waiting for you already. Approve it or put it aside first.'],
    no_plan: ['cowork_plan_refused', 'This assignment has no approved steps to change.'],
};

/** Work out the change and keep it as a proposal; throws why it is not one, in words. */
async function workOutChange(item: Item, edit: ChangeEdit, job: ProposalRequest['job'], deps: ProposalDeps): Promise<void> {
    const approved = await deps.plans.getApprovedPlan(item.id);
    const outcome = await propose(item, {
        kind: 'repair', reasonCode: 'owner_request', stepId: null, stepTitle: null, facts: { kind: 'owner_request' }, job,
        ownerRequest: edit.instruction, scope: edit.scope, remove: edit.remove, parameter: edit.parameter,
        userOrgId: await deps.orgOf?.(item.userId) ?? null, briefAddition: await additionOf(item, approved, edit, deps),
    }, deps);
    if (outcome === 'proposed') return;
    const [code, message] = NO_CHANGE[outcome] ?? ['cowork_change_failed', 'Bee could not work out this change. Say it in other words, or try again.'];
    throw new HttpError(409, code, message);
}

/** The change as a job: answers it at once, or (a caller that waits) how it ended. */
async function changeAsJob(item: Item, edit: ChangeEdit, jobs: JobDeps, background: boolean, deps: ProposalDeps): Promise<{ proposals: ProposalView[]; job?: PlanJobView | null }> {
    const { job, started } = await startJob({
        item, kind: 'change', briefHash: null,
        work: async (handle) => { await workOutChange(item, edit, handle, deps); return {}; },
    }, jobs);
    if (!started) throw new HttpError(409, 'cowork_plan_making', 'Bee is still working on this assignment. Wait until it is done, or stop it.');
    if (background) return { proposals: [], job: jobViewOf(job, item) };
    await jobDone(job.jobId);
    const ended = await jobs.jobs.getJob(item.id);
    if (ended?.jobId === job.jobId && ended.status !== 'done') throw new HttpError(ended.errorCode === 'ai_unavailable' ? 503 : 422, ended.errorCode ?? 'cowork_change_failed', ended.errorText ?? 'Bee could not work out this change. Try again.');
    return proposalsOf(item, deps);
}

/** A request from the authenticated task owner, tested on a copy before it is offered. */
export async function requestChange(item: Item, edit: ChangeEdit, deps: ProposalDeps = proposalDeps(), { background = false }: { background?: boolean } = {}): Promise<{ proposals: ProposalView[]; job?: PlanJobView | null }> {
    // One made on another plan than the approved one no longer waits for anybody: it is put aside before it is counted.
    await deps.store.markStale(item.id, (await deps.plans.getApprovedPlan(item.id))?.fingerprint ?? null);
    const existing = await deps.store.openProposalOf(item.id, 'repair');
    if (existing) throw new HttpError(409, 'cowork_open_change', 'A change is waiting for you already. Approve it or put it aside first.');
    if (deps.jobs) return changeAsJob(item, edit, deps.jobs, background, deps);
    await workOutChange(item, edit, undefined, deps);
    return proposalsOf(item, deps);
}

