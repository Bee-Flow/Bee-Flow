/** Pure fields shared by live action reports and stored test history. Never load the runner here. */
import type { StepReport } from '../mcpRunReport.mts';

export const diagnosticKey = (s?: string) => s && /^[a-zA-Z0-9._[\]-]{1,160}$/.test(s) ? s : undefined;

/** Never carry the step's result, prompt or free-form error. */
export function stepMetadata(s: StepReport): StepReport {
    return {
        path: diagnosticKey(s.path) ?? 'step', kind: diagnosticKey(s.kind) ?? 'unknown', status: s.status,
        ms: s.ms, code: diagnosticKey(s.code), attempts: s.attempts, iteration: s.iteration,
        handled: s.handled, mocked: s.mocked,
    };
}
