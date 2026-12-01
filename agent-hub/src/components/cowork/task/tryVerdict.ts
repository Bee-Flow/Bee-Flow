/**
 * How a test of the steps ended, one way for every place that says it (the orb, the Steps view): the server's verdict
 * when the plan's try-out record has it (it also fails a test in which a step was never reached), else the run itself.
 */
import type { PlanState, PlanTried, PlanTryState } from '@/api/coworkPlan.types';

/** The plan's own record of the test of exactly these steps, once it is closed. */
export function keptVerdict(plan: PlanState | undefined) {
    return plan?.tried?.current && plan.tried.status !== 'running' ? plan.tried : null;
}

/** Why the test did not pass, where the server says it in a plain sentence (no code, no class of an error); '' otherwise. */
export function plainProblem(tried: PlanTried | null | undefined): string {
    const text = tried?.problems[0]?.trim() ?? '';
    return text && text.length <= 200 && !/[`(){}[\]]|\w(?:Error|Exception)\b/.test(text) ? text : '';
}

/** The step the test stopped at, if any. */
export function stoppedAt(state: PlanTryState) {
    return state.steps.find((s) => s.status === 'failed' || s.status === 'error');
}

export function testFailed(plan: PlanState | undefined, state: PlanTryState): boolean {
    const kept = keptVerdict(plan);
    return kept ? kept.status === 'failed' : !!state.error || !!stoppedAt(state);
}
