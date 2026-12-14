/**
 * How a test of the steps ended, one way for every place that says it (the orb, the Steps view): the server's verdict
 * when the plan's try-out record has it (it also fails a test in which a step was never reached), else the run itself.
 */
import type { PlanState, PlanTried, PlanTryState } from '@/api/coworkPlan.types';

/** A new test can finish before the plan refreshes. The fingerprint alone cannot identify its verdict. */
export function keptVerdict(plan: PlanState | undefined, state?: PlanTryState | null) {
    const tried = plan?.tried;
    if (!tried?.current || tried.status === 'running') return null;
    if (state?.tryId && tried.tryId && state.tryId !== tried.tryId) return null;
    return tried;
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

export const testStopped = (state: PlanTryState) => state.status === 'cancelled' || state.status === 'stopped';

export function testFailed(plan: PlanState | undefined, state: PlanTryState): boolean {
    if (testStopped(state)) return false;
    if (state.status === 'failed' || state.status === 'error' || state.error || state.problems?.length || stoppedAt(state)) return true;
    return keptVerdict(plan, state)?.status === 'failed';
}
