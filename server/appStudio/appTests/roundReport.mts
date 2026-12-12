/**
 * What one round of tests answers besides the tests themselves (./runTests.mts): the counts per
 * status, the worst status, the counts per test kind, and one fixed sentence per failure. Nothing
 * here calls a model or reads the database.
 */

import { statusRank } from './testTypes.mts';
import type { Obj, TestReport, TestStatus } from './testTypes.mts';

const MAX_FAILURES = 50;

export function summarise(tests: TestReport[]): Record<string, number> {
    const n = (s: TestStatus): number => tests.filter((t) => t.status === s).length;
    return { total: tests.length, passed: n('passed'), failed: n('failed'), error: n('error'), infra: n('infra'), notRun: n('not_run') };
}

/** The worst status of a round; passed when there is nothing to run. */
export function verdictOf(tests: TestReport[]): TestStatus {
    return tests.reduce<TestStatus>((worst, t) => (statusRank(t.status) > statusRank(worst) ? t.status : worst), 'passed');
}

/** A fixed sentence per failure: no model call. */
export function explainFailures(tests: TestReport[]): Obj[] {
    const out: Obj[] = [];
    for (const t of tests) {
        if (t.status === 'failed') {
            for (const f of t.failures) {
                const step = /^steps\[/.test(f.path) ? f.path.split('.')[0] : null;
                const expected = f.expected === undefined ? '' : ` ${JSON.stringify(f.expected)}`;
                out.push({
                    test: t.name, testId: t.id, path: f.path, expected: f.expected ?? null, actual: f.actual, step,
                    explain: f.reason ? `${f.path}: ${f.reason}.` : `${f.path} is ${JSON.stringify(f.actual)}; the test expects ${f.op}${expected}.`,
                });
            }
        } else if (t.status === 'error' || t.status === 'infra') {
            out.push({ test: t.name, testId: t.id, path: null, expected: null, actual: null, step: null, code: t.code ?? t.status, explain: t.error ?? t.status });
        }
    }
    return out.slice(0, MAX_FAILURES);
}

/** The verdict and counts per test kind. */
export function partsOf(tests: TestReport[]): Obj {
    const parts: Record<string, TestReport[]> = {};
    for (const t of tests) (parts[t.kind] ??= []).push(t);
    return Object.fromEntries(Object.entries(parts).map(([k, list]) => [k, { verdict: verdictOf(list), ...summarise(list) }]));
}
