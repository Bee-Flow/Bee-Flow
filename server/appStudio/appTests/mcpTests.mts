/** Extra MCP operations around the shared test reader, writer and runner. */
import { isObject } from '../mcpRunActionPolicy.mts';
import { getTestRun, listTestRuns } from './roundHistory.mts';
import { resultOf } from './roundReport.mts';
import { defaultTestDeps, readTest, removeTest, runTests, saveTest, upsertTest } from './runTests.mts';
import type { Obj, TestDeps, TestReport } from './testTypes.mts';

export const listTestRunsTool = (args: Obj, userId: string) => listTestRuns(args, userId, defaultTestDeps());
export const getTestRunTool = (args: Obj, userId: string) => getTestRun(args, userId, defaultTestDeps());

export async function getTestTool(args: Obj, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const testId = typeof args.testId === 'string' ? args.testId.trim() : '';
    if (!testId) return { error: 'app_get_test needs a testId from app_list_tests.' };
    // Omit old revisions and their authors. Apply the same editor and raw-data restrictions as the Tests tab.
    return readTest(String(args.appId), testId, userId, deps, false);
}

const deletionHint = {
    error: 'Saving a test cannot delete it.',
    _fixHint: 'To delete one test, read app_get_test and use app_delete_test with its exact testId and expectRevision.',
};

export async function legacySaveTestTool(args: Obj, userId: string): Promise<Obj> {
    if (args.remove !== undefined) return deletionHint;
    if (args.confirm !== undefined) return { error: 'Only a person can confirm a test in the Tests tab.' };
    return saveTest(args, userId);
}

export async function deleteTestTool(args: Obj, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const { expectRevision } = args;
    const testId = typeof args.testId === 'string' ? args.testId.trim() : '';
    if (!testId || testId.length > 80 || Object.keys(args).some(k => !['appId', 'testId', 'expectRevision'].includes(k))) {
        return { error: 'app_delete_test takes a single testId from app_list_tests and an optional expectRevision.' };
    }
    if (expectRevision !== undefined && (!Number.isSafeInteger(expectRevision) || Number(expectRevision) < 1)) {
        return { error: 'expectRevision must be the positive integer revision of the test you read.' };
    }
    return removeTest(String(args.appId), testId, userId, deps, expectRevision as number | undefined);
}

function unverified(saved: Obj, reason: Obj): Obj {
    return {
        ...saved,
        verification: {
            status: 'not_run', code: reason.code ?? 'verification_unavailable',
            error: reason.error ?? 'Verification could not finish.',
            _fixHint: 'The test was saved. Check app_list_tests and retry with app_run_tests using only the saved test id.',
        },
    };
}

async function verifySaved(saved: Obj, appId: string, userId: string, deps: TestDeps): Promise<Obj> {
    const t = saved.test;
    if (!isObject(t) || typeof t.id !== 'string' || typeof t.kind !== 'string' || typeof t.revision !== 'number') return unverified(saved, {});
    try {
        const pinned = { id: t.id, kind: t.kind, revision: t.revision };
        const round = await runTests({ appId, only: [t.id], expectVersion: saved.definitionVersion }, userId, deps, pinned);
        const result = Array.isArray(round.tests) ? round.tests[0] : null;
        if (!isObject(result)) return unverified(saved, round);
        const { stale: _stale, previousStatus: _previous, ...test } = t;
        const lastResult = resultOf(result as TestReport, String(round.roundId));
        const { status, code, error, _fixHint, ms, runId } = result;
        return {
            ...saved,
            test: status === 'not_run' ? t : { ...test, status, lastResult, lastRoundId: round.roundId, lastRunAt: round.finishedAt, lastRunId: runId ?? null },
            verification: { ...pinned, status, code, error, _fixHint, ms, runId, roundId: round.roundId, historyAvailable: round.historyAvailable, releaseId: round.releaseId, place: round.place, failures: round.failures },
        };
    } catch {
        // The write already succeeded. Never invite the client to repeat it after a renderer or store failure.
        return unverified(saved, {});
    }
}

export async function upsertTestTool(args: Obj, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const { verify, ...write } = args;
    if (verify !== undefined && typeof verify !== 'boolean') return { error: 'verify must be true or false.' };
    if (write.remove !== undefined) return deletionHint;
    if (write.confirm !== undefined) return { error: 'Only a person can confirm a test in the Tests tab.' };
    const saved = await upsertTest(write, userId, deps, 'ai');
    if (saved.error && String(saved._fixHint).includes('app_propose_expectation')) {
        return { ...saved, _fixHint: 'Read app_get_test and retain every saved expectation. A person reviews changes in the Tests tab.' };
    }
    return verify && saved.ok ? verifySaved(saved, String(args.appId), userId, deps) : saved;
}
