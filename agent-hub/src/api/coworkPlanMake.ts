// "Make a plan": POST /api/cowork/:id/plan/make and its stream (server/routes/coworkPlannerRoutes.js). A refusal
// comes back as an ordinary answer with a sentence; otherwise the answer is a stream of `progress`, ending in `done`
// with the plan, or in `error` with a sentence.
//
// The making is a job of the server: leaving the stream leaves it alone, and starting it again while it runs is that
// same job. `startPlanMaking` starts it without a stream; its state is then the plan's own (`PlanState.job`).
//
// The request is handed in (by default the typed request layer), so a test reads a stream it wrote itself.

import { apiFetch, apiJson } from './typedRequest';
import { readEventStream } from './readEventStream';
import type { PlanJob, PlanMakeOutcome, PlanMakeProgress, PlanState } from './coworkPlan.types';

type MakeRequest = (id: string, signal: AbortSignal, fromRuns?: boolean, replaceId?: string) => Promise<Response>;

const defaultRequest: MakeRequest = (id, signal, fromRuns = false, replaceId) => apiFetch('POST /api/cowork/{id}/plan/make', { params: { id }, ...(fromRuns || replaceId ? { body: { fromRuns, replaceId } } : {}), init: { signal } });

/** Start making the steps of an item, or find the making that runs already. A refusal throws with its sentence and code. */
export async function startPlanMaking(id: string, { fromRuns = false, replaceId }: { fromRuns?: boolean; replaceId?: string } = {}): Promise<PlanJob | null> {
    const body = { background: true, ...(fromRuns ? { fromRuns } : {}), ...(replaceId ? { replaceId } : {}) };
    return (await apiJson<'POST /api/cowork/{id}/plan/make', { job?: PlanJob | null }>('POST /api/cowork/{id}/plan/make', { params: { id }, body })).job ?? null;
}

interface MakeEvent {
    error?: unknown;
    summary?: unknown;
    state?: PlanState;
}

/** The sentence of an answer that is no stream. */
async function refusalOf(response: Response): Promise<string> {
    // An answer that is not JSON (a gateway's page) has no sentence: the status says it.
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return typeof body?.error === 'string' && body.error ? body.error : `HTTP ${response.status}`;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * Make the plan of an item and follow it until it is over. Resolves with how it ended; a caller that stops following
 * (the signal) rejects with the AbortError, and the making goes on without it.
 */
export async function makeCoworkPlan(
    id: string,
    { signal, onProgress, fromRuns = false, replaceId }: { signal: AbortSignal; onProgress?: (progress: PlanMakeProgress) => void; fromRuns?: boolean; replaceId?: string },
    request: MakeRequest = defaultRequest,
): Promise<PlanMakeOutcome> {
    // fromRuns: "make it routine", the planner reads what the item's past runs did.
    const response = await request(id, signal, fromRuns, replaceId);
    if (!response.ok || !response.body) return { state: null, summary: '', error: await refusalOf(response) };
    const outcome: PlanMakeOutcome = { state: null, summary: '', error: null };
    for await (const { event, data } of readEventStream<MakeEvent | PlanMakeProgress>(response, { signal })) {
        if (event === 'progress') onProgress?.(data as PlanMakeProgress);
        else if (event === 'done') Object.assign(outcome, { state: (data as MakeEvent).state ?? null, summary: text((data as MakeEvent).summary) });
        else if (event === 'error') outcome.error = text((data as MakeEvent).error) || null;
    }
    // A stream that ended without saying how is a failure, not a plan.
    if (!outcome.state && !outcome.error) outcome.error = '';
    return outcome;
}
