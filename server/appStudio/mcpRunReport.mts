/** What a caller learns from a Studio action run. Apply the same result and error limits
 * to local calculations, model calls and other steps before they enter the report. */
import { MAX_ERROR_CHARS, trimResult } from './mcpRunActionPolicy.mts';
import type { StepEndEvent } from './sequenceWalk.mts';
import { isLocalAnalysis } from './analytics/values.mts';

export type StepStatus = 'ok' | 'skipped' | 'refused' | 'error' | 'deferred';
export type StepReport = {
    path: string; kind: string; status: StepStatus; result?: unknown; error?: string; code?: string;
    ms?: number; mocked?: boolean; iteration?: number;
    /** Attempts of a retried step (only when more than one). */
    attempts?: number;
    /** The step failed and its onError handler ran; the run went on. */
    handled?: boolean;
};
export type RunReport = {
    ok: boolean; dryRun: boolean; actionId: string; definitionVersion?: number; steps: StepReport[]; vars?: unknown;
    stopped?: string; truncated?: boolean; notes: string[];
    /** True when the run took no paid run budget. Local analysis uses the read budget. */
    free: boolean;
    /** How many step runs got their mocked answer. */
    mocked: number;
    /** A background action: the lockKey this run resolved and the progress variable. */
    background?: { lockKey: string | null; progressVar: string | null };
    /** The run log row of this run (app_get_run reads it). */
    runId?: string;
    /**
     * A step that writes rows reached the executor in a test twin: the twin is put back after the
     * test. Counted by the run itself, so it holds when the report of the steps stopped at its cap.
     */
    wroteRows?: true;
    /** A test facility was unavailable, even if an action handled the refusal. */
    testIssue?: { code: string; error?: string };
};
export type RunOutcome = RunReport | { error: string; _fixHint?: string; code?: string; retryAfterSecs?: number };

export function reportOf(e: StepEndEvent): StepReport {
    const error = e.error ?? e.note;
    return {
        path: e.path, kind: e.kind, status: e.status,
        ...(e.result !== undefined ? { result: trimResult(e.result) } : {}),
        ...(error !== undefined ? { error: String(error).slice(0, MAX_ERROR_CHARS) } : {}),
        ...(e.code ? { code: e.code } : {}),
        ms: e.ms,
        ...(e.mocked ? { mocked: true } : {}),
        ...(e.iteration !== null ? { iteration: e.iteration } : {}),
        ...(e.attempts !== undefined && e.attempts > 1 ? { attempts: e.attempts } : {}),
        ...(e.handled ? { handled: true } : {}),
    };
}

export function dryRunNote(run: { chargedHere: boolean; reports: StepReport[] }): string {
    if (run.chargedHere) return 'dryRun: nothing was written or sent. AI steps that were not mocked ran and cost the owner\'s AI budget like a click.';
    if (run.reports.some((s) => isLocalAnalysis(s.kind) && !s.mocked && s.status === 'ok')) {
        return 'dryRun: local analysis ran in Bee Flow. No model was called and nothing was written or sent.';
    }
    return 'dryRun: nothing was written or sent. No step reached the model or the executor, so this run was free.';
}
