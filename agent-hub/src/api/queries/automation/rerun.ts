// Re-run from a step with the data of an earlier run: the plan the server
// reports first (GET /:id/steps/:stepId/rerun-plan) and the run itself
// (POST /:id/steps/:stepId/run with seedRunId). The server refuses to run
// anything that sends or writes until the caller confirmed it.

import { apiFetch } from '@/api/typedRequest';
import { failure } from './http';

export interface RerunSideEffect {
    stepId: string;
    type: string;
    tool: string | null;
    label: string | null;
    effect: 'writes' | 'sends';
}

export interface RerunPlan {
    planToken: string;
    simulated: string[];
    seedRunId: string;
    /** Every step that would execute (an upper bound: untaken branches are in it). */
    willExecute: string[];
    /** Steps the chosen run has no recorded output for. */
    missingUpstream: string[];
    sideEffects: RerunSideEffect[];
    requiresConfirm: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const stringList = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

/** Ignore no action in a confirmation. An incomplete list cannot be approved. */
export function readLiveEffects(raw: unknown): RerunSideEffect[] | null {
    if (!Array.isArray(raw)) return null;
    const steps: RerunSideEffect[] = [];
    for (const e of raw) {
        if (!isRecord(e) || typeof e.stepId !== 'string' || !e.stepId) return null;
        steps.push({
            stepId: e.stepId,
            type: String(e.type ?? ''),
            tool: typeof e.tool === 'string' ? e.tool : null,
            label: typeof e.label === 'string' ? e.label : null,
            effect: e.effect === 'sends' ? 'sends' : 'writes',
        });
    }
    return steps;
}

function parseRerunPlan(raw: unknown, seedRunId: string): RerunPlan | null {
    if (!isRecord(raw) || raw.seedRunId !== seedRunId || typeof raw.planToken !== 'string' || !raw.planToken.trim()) return null;
    const { simulated, willExecute, missingUpstream, requiresConfirm } = raw;
    if (!stringList(simulated) || !stringList(willExecute) || !stringList(missingUpstream)) return null;
    const sideEffects = readLiveEffects(raw.sideEffects);
    if (!sideEffects || typeof requiresConfirm !== 'boolean' || (requiresConfirm && !sideEffects.length)) return null;
    return { seedRunId, planToken: raw.planToken, simulated, willExecute, missingUpstream, sideEffects, requiresConfirm };
}

/** What re-running from `stepId` with the data of `seedRunId` would do, without doing it. */
export async function fetchRerunPlan(automationId: string, stepId: string, seedRunId: string): Promise<RerunPlan | null> {
    const res = await apiFetch('GET /api/automation/{id}/steps/{stepId}/rerun-plan', {
        params: { id: automationId, stepId }, query: { seedRunId, mode: 'from' },
    });
    if (!res.ok) throw await failure(res, `Re-run plan ${res.status}`);
    const body: unknown = await res.json().catch(() => null);
    return parseRerunPlan(isRecord(body) ? body.rerunPlan : null, seedRunId);
}

/** Run `stepId` and everything after it, fed by the recorded outputs of `seedRunId`. Resolves to the new run's id. */
export async function rerunFromStep(
    automationId: string, stepId: string, seedRunId: string, confirmSideEffects: boolean, planToken: string,
): Promise<string | null> {
    const body = { mode: 'from' as const, seedRunId, confirmSideEffects, planToken };
    const res = await apiFetch('POST /api/automation/{id}/steps/{stepId}/run', {
        params: { id: automationId, stepId }, body,
    });
    if (!res.ok) throw await failure(res, `Re-run ${res.status}`);
    const reply: unknown = await res.json().catch(() => null);
    const run = isRecord(reply) && isRecord(reply.run) ? reply.run : null;
    return run && typeof run.id === 'string' ? run.id : null;
}
