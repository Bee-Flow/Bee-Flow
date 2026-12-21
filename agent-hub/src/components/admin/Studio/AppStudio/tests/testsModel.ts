/**
 * The Tests view's pure parts: the pill and the words of a status, the dot beside the save
 * status, the line under a test's name, the spec text of the form and what "Bewerken" drafts.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Coverage, TestOutcome, TestsList, TestStatus, TestSummary } from './testsApi';
import { isUnary, shownValue } from './specForm';
import { opWord, pathLabel } from './specWords';
import { sayMsg } from './sayMsg';
import { nOf } from '@/utils/plural';
import type { GoLiveLine } from './goLiveApi';

/** The StatusPill status of a test status: a failure and an error are both red, a round cut short waits. */
export type PillStatus = 'done' | 'failed' | 'waiting' | 'draft';

const PILL: Record<TestStatus, PillStatus> = { passed: 'done', failed: 'failed', error: 'failed', infra: 'waiting', not_run: 'draft' };

export function pillOf(status: TestStatus): PillStatus {
    return PILL[status] ?? 'draft';
}

const STATUS_WORD: Record<TestStatus, [string, string]> = {
    passed: ['studio_tests.status_passed', 'Passed'],
    failed: ['studio_tests.status_failed', 'Failed'],
    error: ['studio_tests.status_error', 'Error'],
    infra: ['studio_tests.status_infra', 'Not run to the end'],
    not_run: ['studio_tests.status_not_run', 'Not run'],
};

export function statusWord(status: TestStatus, t: TranslateFn, stale?: boolean): string {
    if (stale) return t('studio_release.stale', 'Out of date');
    const [key, english] = STATUS_WORD[status] ?? STATUS_WORD.not_run;
    return t(key, english);
}

const COVERAGE_WORD: Record<Coverage, [string, string]> = {
    confirmed: ['studio_tests.confirmed', 'Confirmed'],
    unconfirmed: ['studio_tests.unconfirmed', 'Not confirmed'],
    characterisation: ['studio_tests.characterisation', 'Current behaviour, not confirmed'],
    smoke: ['studio_tests.smoke', 'Smoke test: only checks that it runs'],
};

export function coverageWord(coverage: Coverage, t: TranslateFn): string {
    const [key, english] = COVERAGE_WORD[coverage] ?? COVERAGE_WORD.unconfirmed;
    return t(key, english);
}

/**
 * The line under a test's name: what it is about (in the person's words), its revision, its
 * coverage, and with a `locale` (the list) when it last ran, in that locale.
 */
export function metaLine(test: TestSummary, t: TranslateFn, about: string = test.label, locale?: string): string {
    const parts = [about, t('studio_tests.revision', 'Revision {n}', { n: test.revision }), coverageWord(test.coverage, t)];
    if (locale) {
        parts.push(test.lastRunAt
            ? t('studio_tests.last_run_at', 'Last run {when}', { when: new Date(test.lastRunAt).toLocaleString(locale) })
            : t('studio_tests.never_run', 'Not run yet'));
    }
    return parts.join(' · ');
}

/** What "Run all" says when it is done: all pass, or how many of how many. */
export function runAllSentence(summary: { total: number; passed: number }, t: TranslateFn): string {
    if (!summary.total) return t('studio_tests.run_empty', 'No tests ran.');
    return summary.passed === summary.total
        ? t('studio_tests.run_all_passed', 'Every test passes ({total}).', { total: summary.total })
        : t('studio_tests.run_all_result', '{passed} of {total} tests pass.', { passed: summary.passed, total: summary.total });
}

/** The dot beside the save status: red when a test fails, green when all pass, hollow when some did not run; none without tests. */
export type TestsDot = 'failed' | 'passed' | 'unknown' | null;

export function dotOf(tests: readonly TestSummary[] | null | undefined): TestsDot {
    if (!tests?.length) return null;
    if (tests.some((x) => x.status === 'failed' || x.status === 'error')) return 'failed';
    return tests.every((x) => x.status === 'passed') ? 'passed' : 'unknown';
}

/** The test a new one starts from: the action's run, with one expectation that it ends well. */
export function newSpec(): Record<string, unknown> {
    return { scope: {}, mock: {}, expect: [{ path: 'ok', op: 'is', value: true }] };
}

export function specText(spec: Record<string, unknown> | null | undefined): string {
    return JSON.stringify(spec ?? newSpec(), null, 2);
}

/** The spec of the form's text, or why it is not one. */
export function readSpec(text: string): { spec: Record<string, unknown> } | { error: 'invalid_json' } {
    try {
        const v: unknown = JSON.parse(text);
        return v && typeof v === 'object' && !Array.isArray(v) ? { spec: v as Record<string, unknown> } : { error: 'invalid_json' };
    } catch {
        return { error: 'invalid_json' };
    }
}

/** What "Bewerken" drafts in the chat about one test, in the person's language: the person finishes the sentence. */
export function askAiText(test: Pick<TestSummary, 'name' | 'label'>, t: TranslateFn, about: string = test.label): string {
    return `${t('studio_tests.ask_ai_draft', 'Change the test “{name}” ({about}):', { name: test.name, about })} `;
}

/** The outcomes of a round by test id, so each row and the open panel find their own. */
export function indexOutcomes(tests: readonly TestOutcome[] | null | undefined, releaseId?: string, roundId?: string): Record<string, TestOutcome> {
    const out: Record<string, TestOutcome> = {};
    for (const x of tests ?? []) if (x?.id) out[x.id] = releaseId ? { ...x, releaseId, ...(roundId ? { roundId } : {}) } : x;
    return out;
}

/** A run in this tab can be older than a saved edit, a policy change or another person's run. */
export function currentOutcomes(list: TestsList | undefined, cache: Record<string, TestOutcome>): Record<string, TestOutcome> {
    const out: Record<string, TestOutcome> = {};
    for (const test of list?.tests ?? []) {
        const run = cache[test.id];
        if (!run || test.stale || run.releaseId !== list?.releaseId) continue;
        if (run.revision !== undefined && run.revision !== test.revision) continue;
        if (test.lastResult && test.lastResult.roundId !== run.roundId) continue;
        if (test.lastRunId && run.runId && test.lastRunId !== run.runId) continue;
        out[test.id] = run;
    }
    return out;
}

/** The status a row shows: this session's outcome when there is one, else the stored last status. */
export function shownStatus(test: Pick<TestSummary, 'id' | 'status'>, outcomes: Record<string, TestOutcome>): TestStatus {
    return outcomes[test.id]?.status ?? test.status;
}

function countedEffect(path: string, t: TranslateFn) {
    if (path === 'sent.count') return t('studio_tests.count_emails', 'Simulated emails');
    if (path === 'wouldWrite.count') return t('studio_tests.count_writes', 'Simulated data changes');
    if (path === 'effects.count') return t('studio_tests.count_effects', 'Other simulated actions');
    return pathLabel(t, path);
}

function comparisonValue(value: unknown, t: TranslateFn): string {
    if (typeof value !== 'boolean') return shownValue(value);
    return value ? t('studio_tests.sample_true', 'Yes') : t('studio_tests.sample_false', 'No');
}

/** Describe the check in words and keep expected and observed values in the same order. */
function failureLine(f: TestOutcome['failures'][number], t: TranslateFn): string {
    const what = pathLabel(t, f.path);
    // A line that already says what it is about (the buttons, a step of a journey, the look) is shown as it is.
    if (f.reason && /^(reach\.|journey\[|snapshot$|layout$)/.test(f.path)) return sayMsg(t, f.reasonMsg, f.reason);
    if (f.reason) return t('studio_tests.failure_reason', '{what}: {reason}', { what, reason: sayMsg(t, f.reasonMsg, f.reason) });
    const op = f.op ?? 'is';
    const simple = (typeof f.actual === 'number' || typeof f.actual === 'boolean') && typeof f.expected === typeof f.actual;
    if ((op === 'eq' || op === 'is') && simple) {
        return t('studio_tests.failure_number', '{what} · expected {expected}, got {actual}.', {
            what: countedEffect(f.path, t), expected: comparisonValue(f.expected, t), actual: comparisonValue(f.actual, t),
        });
    }
    const actual = f.actual === undefined ? t('studio_tests.failure_nothing', 'nothing') : shownValue(f.actual);
    return isUnary(op)
        ? t('studio_tests.failure_unary', '{what} is {actual}; the test expects: {op}.', { what, actual, op: opWord(t, op) })
        : t('studio_tests.failure_line', '{what} is {actual}; the test expects: {op} {expected}.', { what, actual, op: opWord(t, op), expected: shownValue(f.expected) });
}

/** The run drew a screen whose look nobody approved yet: it waits for a person, it is no error of the app. */
export function lookWaits(outcome: Pick<TestOutcome, 'status' | 'code'> | null | undefined): boolean {
    return !!outcome && outcome.status === 'error' && outcome.code === 'no_baseline';
}

/** The lines a run gave about one test: the hint first, then each failed expectation in words. */
export function outcomeLines(outcome: TestOutcome | null | undefined, t: TranslateFn): string[] {
    if (!outcome || outcome.status === 'passed') return [];
    const lines: string[] = [];
    if (lookWaits(outcome)) return [t('studio_tests.look_waits', 'No look of this screen is approved yet. The look this run drew waits below: approve it, and the test compares with it from then on.')];
    if (outcome.error) lines.push(outcome.error);
    if (outcome._fixHint) lines.push(outcome._fixHint);
    for (const f of outcome.failures ?? []) lines.push(failureLine(f, t));
    return lines.slice(0, 20);
}

const DIAGNOSTIC_WORD: Record<string, [string, string]> = {
    needs_mock: ['studio_tests.issue_mock', 'An external step needs a mock response.'],
    test_data: ['studio_tests.issue_data', 'Check the test rows and references to them.'],
    stale: ['studio_tests.issue_spec', 'This test no longer matches the app. Check its target and steps.'],
    no_renderer: ['studio_tests.issue_renderer', 'The screen renderer was unavailable.'],
    no_baseline: ['studio_tests.issue_baseline', 'This screen needs an approved baseline.'],
};

export function issueText(code: string | undefined, t: TranslateFn): string | null {
    if (!code) return null;
    const wording = Object.hasOwn(DIAGNOSTIC_WORD, code) ? DIAGNOSTIC_WORD[code] : undefined;
    return wording ? t(...wording) : t('studio_tests.issue_code', 'Run error · {code}', { code });
}

/** The list carries only safe, short check locations and codes. */
export function storedIssue(test: TestSummary, t: TranslateFn): string | null {
    if (test.stale || !test.lastResult || test.status === 'passed') return null;
    const { paths, code } = test.lastResult;
    if (code && Object.hasOwn(DIAGNOSTIC_WORD, code)) return issueText(code, t);
    if (paths.length) return t('studio_tests.issue_checks', 'Failed checks · {checks}', { checks: paths.map(path => pathLabel(t, path)).join(', ') });
    return issueText(code, t);
}

/** Why a builder has no Run (collab/buildRights.ts `tests_run`): the owner runs the tests. */
export function runOwnerOnly(t: TranslateFn): string {
    return t('studio_tests.run_owner_only', 'The owner of the app runs the tests: a run uses their connections.');
}

/**
 * What ticking a line's box does, in words: for failing tests that the app goes live all the same,
 * with how many fail; for any other line that the person saw it.
 */
export function ackLabel(line: GoLiveLine, t: TranslateFn): string {
    if (line.code !== 'tests_red') return t('studio_tests.golive_ack', 'Acknowledge');
    const count = line.msg?.values?.count;
    return typeof count === 'number' && count > 0
        ? nOf(t, 'studio_tests.golive_ack_tests_red', count, 'Publish anyway, although {count} test fails', 'Publish anyway, although {count} tests fail')
        : t('studio_tests.golive_ack_tests_red_any', 'Publish anyway, although tests fail');
}
