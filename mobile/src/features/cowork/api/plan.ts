/**
 * A task's fixed steps over /api/cowork/:id/plan (server routes/coworkPlanRoutes.js, coworkPlannerRoutes.js): read
 * them, test them once (reads run for real, nothing is changed or sent), approve exactly the steps that were looked
 * at (their fingerprint), and have Bee make them. The phone starts the making in the background and follows the task.
 */

import { api } from '@/core/api/client';

import { readPlanState, readTryStart, readTryState } from './planReaders';
import type { PlanState, PlanTryState } from '../model/planTypes';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}/plan`;

export async function getPlan(id: string, signal?: AbortSignal): Promise<PlanState> {
    return readPlanState(await api.get<unknown>(path(id), { signal }));
}

/** Start one test; answers as soon as it started. */
export async function startPlanTry(id: string): Promise<{ tryId: string }> {
    return readTryStart(await api.post<unknown>(`${path(id)}/try`));
}

export async function getPlanTry(id: string, tryId: string, signal?: AbortSignal): Promise<PlanTryState> {
    return readTryState(await api.get<unknown>(`${path(id)}/try/${encodeURIComponent(tryId)}`, { signal }));
}

/** Approve the steps that were looked at: a run follows exactly that copy. */
export async function approvePlan(id: string, fingerprint: string): Promise<PlanState> {
    return readPlanState(await api.post<unknown>(`${path(id)}/approve`, { fingerprint }));
}

/** Have Bee make the steps (again) and test them once, in the background; the task's `planJob` follows it. */
export async function makePlan(id: string): Promise<void> {
    await api.post(`${path(id)}/make`, { background: true });
}
