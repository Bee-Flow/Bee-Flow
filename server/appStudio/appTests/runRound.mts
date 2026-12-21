/**
 * The execution of one round of an app's tests (./runTests.mts reads its arguments and keeps its
 * outcome): the app's test twin opened for the round and given back after it (goLive/twin.mts),
 * each test in turn by its kind until a cap says the rest is not run, and who may run it when
 * there is no twin (then a run acts as the owner on the app itself, so only the owner).
 */

import { coverageOf } from './coverage.mts';
import { TestDataError } from '../goLive/twinRows.mts';
import { testKindOf } from './kinds.mts';
import { FULL_BUDGET_ENV } from './roundTier.mts';
import { limitText } from '../mcpRunActionPolicy.mts';
import type { RunTarget } from '../mcpRunAction.mts';
import type { Obj, RunCtx, TestDeps, TestReport, TestStatus } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

/** A test the round did not run, with why. */
export function notRun(t: TestRow, reason: string): TestReport {
    return {
        id: t.id, kind: t.kind, target: t.target, name: t.name, status: 'not_run', wasStatus: t.lastStatus, revision: t.revision,
        coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke: testKindOf(t.kind)?.isSmoke(t.spec) ?? false }), free: true, ms: 0, failures: [], error: reason,
    };
}

export function capReason(c: RunCtx, index: number): string | null {
    const { limits } = c;
    if (limits.testsPerCall && index >= limits.testsPerCall) return `not run: more tests than one call runs (${limitText(limits, 'testsPerCall')}); narrow with only.`;
    if (limits.testsBudgetMs && c.deps.run.now() - c.startedAt >= limits.testsBudgetMs) {
        const budget = c.tier === 'full' ? `${FULL_BUDGET_ENV}=${limits.testsBudgetMs}` : limitText(limits, 'testsBudgetMs');
        return `not run: the time budget of this round is used up (${budget}).`;
    }
    return null;
}

/** Each test in turn, by its kind, until a cap says the rest is not run. */
export async function runEach(c: RunCtx, list: TestRow[]): Promise<TestReport[]> {
    const tests: TestReport[] = [];
    for (let i = 0; i < list.length; i += 1) {
        const reason = capReason(c, i);
        const kind = testKindOf(list[i].kind);
        if (reason) tests.push(notRun(list[i], reason));
        else if (kind?.ownerOnly && c.userId !== c.target.app.userId) tests.push(notRun(list[i], 'not run: this test works on the raw data of the warehouse, which only the owner of the app reads.'))
        else if (kind && !kind.outsideTwin && c.twinUnavailable?.code === 'test_data') tests.push(testDataError(list[i], c.twinUnavailable.error));
        else if (!kind) tests.push({ ...notRun(list[i], `This server does not know the test kind "${list[i].kind}".`), status: 'error', code: 'unknown_kind' });
        else {
            try {
                tests.push(await kind.run(c, list[i]));
            } catch (err) {
                // A rejected fixture is local to this test. Never continue on a failed restore or a lost lock.
                if (!(err instanceof TestDataError)) throw err;
                tests.push(testDataError(list[i], err.message));
            }
        }
        c.deps.onProgress?.(tests.length, list.length);
    }
    return tests;
}

export type RoundTwin = Pick<RunCtx, 'twin' | 'twinUnavailable'>;

/** Whether a test of the round runs in the twin: a kind that reads nothing of the app (a code component) needs none. */
export function needsTwin(list: TestRow[]): boolean {
    return list.some((t) => { const kind = testKindOf(t.kind); return !!kind && !kind.outsideTwin; });
}

/** The twin of a round, or why there is none (none asked when the round runs no test). */
export async function twinOfRound(deps: TestDeps, target: RunTarget, wanted: boolean): Promise<RoundTwin> {
    if (!deps.twin || !wanted) return { twin: null, twinUnavailable: null };
    const opened = await deps.twin(target.app, target.def, target.model);
    return 'session' in opened ? { twin: opened.session, twinUnavailable: null } : { twin: null, twinUnavailable: opened.unavailable };
}

/**
 * Why the round does not run: another round holds the twin, or there is no twin and the caller is
 * not the owner (without a twin a run acts as the owner and reads the app's rows).
 */
export function twinRefusal(twin: RoundTwin, notOwner: boolean): Obj | null {
    const why = twin.twinUnavailable;
    if (why?.code === 'busy') return { error: why.error, status: 409, code: 'twin_busy' };
    if (!twin.twin && notOwner) return { error: 'Only the owner runs the tests of this app on this server: they run on the app itself here, not on a test copy.', status: 403, code: 'owner_only' };
    return null;
}

/** Each test of the round, the twin given back after it (test data that does not fit: each twin test an error). */
export async function runInTwin(c: RunCtx, list: TestRow[]): Promise<TestReport[]> {
    try {
        return await runEach(c, list);
    } finally {
        await c.twin?.close();
    }
}

/** Where the tests wrote: the app's test copy, or nowhere (they recorded what they would write), and why. */
export function placeOf(twin: RoundTwin): Obj {
    const why = twin.twinUnavailable;
    return {
        place: twin.twin ? 'twin' : 'app',
        ...(why && why.code !== 'test_data' ? { twinNote: { text: why.error, key: why.key, values: why.values ?? {} } } : {}),
    };
}

/** Test data that does not fit: a test that runs in the twin is an error with that sentence. */
function testDataError(t: TestRow, sentence: string): TestReport {
    return { ...notRun(t, sentence), status: 'error' as TestStatus, code: 'test_data' };
}
