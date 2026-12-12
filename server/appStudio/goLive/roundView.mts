// @typecheck strict
/**
 * The round of a check as the publish dialog reads it (gate.mts viewOf): which tests failed, how
 * many passed of how many ran, and when its report was made. Pure.
 */
import type { RoundVerdict } from './judge.mts';

type RoundTest = { name?: unknown; status?: unknown; code?: unknown };
const testsOf = (tests: unknown): RoundTest[] => (Array.isArray(tests) ? tests as RoundTest[] : []);

/** The names of the tests that did not pass in a round's report: the red line names them. */
export function failingNames(tests: unknown): string[] {
    return testsOf(tests).filter((t) => t.status === 'failed' || t.status === 'error').map((t) => String(t.name ?? '')).filter(Boolean);
}

/** True when a test of the round could not run because this server has no renderer for it (report.mts `no_renderer`). */
export function lacksRenderer(tests: unknown): boolean {
    return testsOf(tests).some((t) => t.status === 'infra' && t.code === 'no_renderer');
}

export type RoundViewInput = { verdict: RoundVerdict; reportId: string | null; jobId: string | null; tests: unknown; at: string | Date | null };

/**
 * The round as the dialog shows it: its verdict, when its report was made (`at`) and how many tests
 * passed of how many ran, so a finished round reads as its result with its time.
 */
export function roundView(round: RoundViewInput): Record<string, unknown> {
    const tests = testsOf(round.tests);
    return {
        verdict: round.verdict, reportId: round.reportId, jobId: round.jobId, tests, at: round.at,
        passed: tests.filter((t) => t.status === 'passed').length, total: tests.length,
    };
}

/**
 * The newest of the reports found for one version (one per verdict at most). Reports of the same
 * moment keep the order they were given in, so a green one still goes before a red one then.
 */
export function newestReport<R extends { createdAt?: string | Date | null }>(found: Array<R | null>): R | null {
    const when = (r: R): number => (r.createdAt ? new Date(r.createdAt).getTime() : 0);
    let best: R | null = null;
    for (const r of found) if (r && (!best || when(r) > when(best))) best = r;
    return best;
}
