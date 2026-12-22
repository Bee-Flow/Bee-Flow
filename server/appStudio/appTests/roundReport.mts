/**
 * What one round of tests answers besides the tests themselves (./runTests.mts): the counts per
 * status, the worst status, the counts per test kind, and one fixed sentence per failure. Nothing
 * here calls a model or reads the database.
 */

import type { TestResult } from '../../stores/studioApp/tests.mts';
import { OUTCOME_FIELDS, stepRootOf } from './expectations.mts';
import { MAX_FILTER, statusRank } from './testTypes.mts';
import type { Obj, TestReport, TestStatus } from './testTypes.mts';

const MAX_FAILURES = 50;

export function summarise(tests: Pick<TestReport, 'status'>[]): Record<string, number> {
    const n = (s: TestStatus): number => tests.filter((t) => t.status === s).length;
    return { total: tests.length, passed: n('passed'), failed: n('failed'), error: n('error'), infra: n('infra'), notRun: n('not_run') };
}

/** The worst status of a round; passed when there is nothing to run. */
export function verdictOf(tests: Pick<TestReport, 'status'>[]): TestStatus {
    return tests.reduce<TestStatus>((worst, t) => (statusRank(t.status) > statusRank(worst) ? t.status : worst), 'passed');
}

/**
 * Keep a failed check recognisable when another client opens the test. Only static check
 * paths and machine codes survive the run, never values, rendered text, steps or error strings.
 */
export function resultOf(t: TestReport, roundId: string): TestResult {
    const paths = t.failures.map(f => f.path).filter(path => /^[a-zA-Z0-9._[\]-]{1,160}$/.test(path)).slice(0, 3);
    const code = t.code && /^[a-z_0-9-]{1,60}$/i.test(t.code) ? t.code : null;
    return { roundId, ms: t.ms, paths, ...(code ? { code } : {}) };
}

function failedStep(t: TestReport, path: string): string | null {
    if (!path.startsWith('steps[')) return null;
    const known = stepRootOf(path, (t.steps ?? []).map(s => s.path));
    // A branch that never ran is absent from the log. Preserve its full path in the diagnosis.
    const parts = path.split('.');
    const end = parts.findIndex(field => OUTCOME_FIELDS.includes(field));
    return end < 0 ? known ?? path : parts.slice(0, end).join('.');
}

function detail(t: TestReport): Obj {
    return {
        test: t.name, testId: t.id, kind: t.kind, status: t.status, revision: t.revision, wasStatus: t.wasStatus,
        ...(t.runId ? { runId: t.runId } : {}), ...(t.code ? { code: t.code } : {}),
        ...(t._fixHint ? { _fixHint: t._fixHint } : {}),
    };
}

/** A fixed sentence per failure. Stop building details at the response limit, even on large rounds. */
export function explainFailures(tests: TestReport[]): Obj[] {
    const out: Obj[] = [];
    for (const t of tests) {
        if (out.length === MAX_FAILURES) break;
        if (t.status === 'passed') continue;
        const head = detail(t);
        if (!t.failures.length) {
            const step = t.steps?.find(s => s.status === 'error' || s.status === 'refused')?.path ?? null;
            out.push({ ...head, path: null, expected: null, actual: null, step, code: t.code ?? t.status, explain: t.error ?? t.status });
        }
        for (const f of t.failures) {
            if (out.length === MAX_FAILURES) break;
            const expected = f.expected === undefined ? '' : ` ${JSON.stringify(f.expected)}`;
            out.push({
                ...head, path: f.path, op: f.op, expected: f.expected ?? null, actual: f.actual, step: failedStep(t, f.path),
                explain: f.reason ? `${f.path}: ${f.reason}.` : `${f.path} is ${JSON.stringify(f.actual)}; the test expects ${f.op}${expected}.`,
            });
        }
    }
    return out;
}

/** Preserve counts and a usable retry even if one failure holds a large table or rendered text. */
function shortField(value: unknown): unknown {
    if (value === undefined) return value;
    const s = typeof value === 'string' ? value : JSON.stringify(value);
    return s.length > 300 ? s.slice(0, 299) + '…' : value;
}

function shortFailures(failures: Obj[]): Obj[] {
    const out: Obj[] = [];
    let left = 12_000;
    for (const f of failures) {
        const small = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, shortField(v)]));
        left -= JSON.stringify(small).length;
        if (left < 0) break;
        out.push(small);
    }
    return out;
}

export function diagnostics(tests: TestReport[], compact: boolean): Obj {
    const issues = tests.filter(t => t.status !== 'passed');
    const total = issues.reduce((n, t) => n + Math.max(1, t.failures.length), 0);
    const all = explainFailures(issues);
    const failures = compact ? shortFailures(all) : all;
    return {
        failures, failuresOmitted: total - failures.length,
        ...(issues.length ? { retry: { only: issues.slice(0, MAX_FILTER).map(t => t.id) }, retryRemaining: Math.max(0, issues.length - MAX_FILTER) } : {}),
    };
}

/** The verdict and counts per test kind. */
export function partsOf(tests: TestReport[]): Obj {
    const parts: Record<string, TestReport[]> = {};
    for (const t of tests) (parts[t.kind] ??= []).push(t);
    return Object.fromEntries(Object.entries(parts).map(([k, list]) => [k, { verdict: verdictOf(list), ...summarise(list) }]));
}
