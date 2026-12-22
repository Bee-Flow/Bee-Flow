/** Persist only structured diagnostics. Scope, mocks, raw errors, model output and any text
 * rendered by the app belong to the live answer and must never be copied into the history. */
import { createRequire } from 'node:module';
import type { RunQuery, SavedOutcome } from '../../stores/studioApp/testRuns.mts';
import { diagnosticKey, stepMetadata } from './reportFields.mts';
import type { ExpectationResult } from './expectations.mts';
import type { Obj, TestDeps, TestReport } from './testTypes.mts';
import { editableApp } from './testRelease.mts';

const nodeRequire = createRequire(import.meta.url);
const MAX_FAILURES = 20;
const MAX_STEPS = 50;
const outcomeWords = new Set(['ok', 'error', 'skipped', 'refused', 'deferred', 'not_run']);
const COUNTER = /^(?:fired|(?:firedAll|sent|effects|wouldWrite|rows\.[a-zA-Z0-9_-]+)\.count)$/;

function valueOf(path: string, value: unknown): unknown {
    if (value === undefined || value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value) && COUNTER.test(path)) return value;
    if (typeof value === 'string' && path.endsWith('.status') && outcomeWords.has(value)) return value;
    return { redacted: true, type: Array.isArray(value) ? 'array' : typeof value };
}

function failureOf(f: ExpectationResult) {
    return {
        path: diagnosticKey(f.path) ?? 'check', op: diagnosticKey(f.op), expected: valueOf(f.path, f.expected),
        actual: valueOf(f.path, f.actual), reasonKey: diagnosticKey(f.reasonMsg?.key),
    };
}

function hintFor(t: TestReport): string | undefined {
    if (t.status === 'passed') return;
    if (t.code === 'needs_mock') return 'Supply a mock for the external step in app_upsert_test.';
    if (t.code === 'test_data' || t.code === 'persona_missing') return 'Check the referenced test rows and personas in Tests.';
    if (t.code === 'stale') return 'Read app_get_test and compare its target and checks with the current draft.';
    if (t.code === 'no_baseline') return 'Check the proposed screen baseline in Tests.';
    if (t.status === 'infra' || t.status === 'not_run') return 'Retry this test alone using app_run_tests with only set to its id.';
    return 'Inspect the saved checks with app_get_test. Run this test again for current values and full diagnostics.';
}

export function savedOutcome(t: TestReport): SavedOutcome {
    const { id, revision, runId, status, ms, wasStatus, retried, coverage, captured } = t;
    const steps = t.steps ?? [];
    const detail = {
        id, revision, runId, status, ms, wasStatus, retried, coverage, captured,
        code: diagnosticKey(t.code), _fixHint: hintFor(t),
        failures: t.failures.slice(0, MAX_FAILURES).map(failureOf),
        failuresOmitted: Math.max(0, t.failures.length - MAX_FAILURES),
        steps: steps.slice(0, MAX_STEPS).map(stepMetadata),
        stepsTruncated: !!t.stepsTruncated || steps.length > MAX_STEPS,
    };
    return { id, revision, status, runId, detail };
}

/** A logging outage must not turn a completed check into a request to repeat a save or a run. */
export async function keepRound(deps: TestDeps, appId: string, report: Obj, tests: TestReport[], started: number) {
    const ended = deps.run.now();
    const timing = { startedAt: new Date(started).toISOString(), finishedAt: new Date(ended).toISOString(), ms: Math.max(0, ended - started) };
    if (!tests.length || !deps.history || deps.recordProposalResult) return { ...timing, historyAvailable: false };
    const { roundId, tier, verdict, releaseId, definitionVersion, selection, summary, parts, place } = report;
    const head = { ...timing, tier, verdict, releaseId, definitionVersion, selection, summary, parts, place };
    try {
        const saved = await deps.history().record(appId, String(roundId), head, tests.map(savedOutcome));
        return { ...timing, historyAvailable: saved };
    } catch (e) {
        nodeRequire('../../telemetry/log').warn('[studio-tests] could not save round details', { code: (e as { code?: string })?.code });
        return { ...timing, historyAvailable: false };
    }
}

function paging(a: Obj, detail: boolean) {
    const limit = a.limit === undefined ? (detail ? 5 : 20) : a.limit;
    const offset = a.offset === undefined ? 0 : a.offset;
    const max = detail ? 10 : 50;
    if (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > max) return { error: 'limit must be an integer from 1 to ' + max + '.' };
    if (!Number.isSafeInteger(offset) || Number(offset) < 0) return { error: 'offset must be a non-negative integer.' };
    return { limit: Number(limit), offset: Number(offset) };
}

function queryOf(a: Obj, detail: boolean): RunQuery | { error: string } {
    const keys = detail ? ['testId', 'roundId', 'runId'] : ['testId'];
    const extra = Object.keys(a).find(k => !['appId', ...keys, 'limit', 'offset'].includes(k));
    if (extra) return { error: 'Unexpected test history argument "' + extra + '".' };
    for (const key of keys) {
        const v = a[key];
        if (v !== undefined && (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(v))) return { error: 'Invalid ' + key + '.' };
    }
    if (detail && !keys.some(key => a[key])) return { error: 'Use roundId from app_list_test_runs, an action runId or a testId.' };
    const page = paging(a, detail);
    if ('error' in page && page.error) return { error: page.error };
    if (detail && page.offset && !a.roundId) return { error: 'Pass the roundId with nextOffset to keep the same round.' };
    return { ...a, ...page } as RunQuery;
}

async function history(args: Obj, userId: string, deps: TestDeps, detail: boolean): Promise<Obj> {
    const q = queryOf(args, detail);
    if ('error' in q) return q;
    const app = await editableApp(deps, String(args.appId), userId);
    if ('error' in app) return app;
    if (app.userId !== userId) return { error: 'Only the app owner may read saved test runs.', status: 403, code: 'owner_only' };
    if (!deps.history) return { error: 'Saved test runs are unavailable.', status: 503 };
    const store = deps.history();
    if (!detail) return { ok: true, ...await store.list(app.id, q) };
    const found = await store.get(app.id, q);
    if (found) return { ok: true, ...found };
    return {
        error: 'Test run not found.', status: 404, code: 'test_run_not_found',
        _fixHint: 'Use app_list_test_runs for available rounds. Deleted tests and expired details are not available.',
    };
}

export const listTestRuns = (args: Obj, userId: string, deps: TestDeps) => history(args, userId, deps, false);
export const getTestRun = (args: Obj, userId: string, deps: TestDeps) => history(args, userId, deps, true);
