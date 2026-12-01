/**
 * What the Cowork list and an item say besides their own row: the making of their steps (./coworkPlanJob.mts), so a
 * list shows it as it is and an opened item finds it again.
 */

import { createRequire } from 'node:module';
import { coworkPlanJobs, type CoworkPlanJobs } from '../stores/coworkPlanJobs.mts';
import type { BriefItem } from '../core/cowork/plan/planBrief.mts';
import { jobViewOf, type PlanJobView } from './coworkPlanJob.mts';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../utils/bestEffort.js') as { fallback: <T>(label: string, err: unknown, value: T) => T };

interface Item extends BriefItem { id: string; planJob?: PlanJobView | null }

/** Put `planJob` on every item of one owner; an unreadable state costs the state, never the list. */
export async function withPlanJobs(items: Item[], userId: string, jobs: Pick<CoworkPlanJobs, 'jobsOf'> = coworkPlanJobs()): Promise<void> {
    const byItem = await jobs.jobsOf(userId).catch((e: unknown) => fallback('usecases/coworkItemState:jobsOf', e, {} as Awaited<ReturnType<CoworkPlanJobs['jobsOf']>>));
    for (const item of items) item.planJob = jobViewOf(byItem[item.id], item);
}

/** The making of one item's steps. */
export async function planJobOf(item: Item, jobs: Pick<CoworkPlanJobs, 'getJob'> = coworkPlanJobs()): Promise<PlanJobView | null> {
    return jobViewOf(await jobs.getJob(item.id).catch((e: unknown) => fallback('usecases/coworkItemState:getJob', e, null)), item);
}
