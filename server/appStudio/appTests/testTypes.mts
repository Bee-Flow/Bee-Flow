/**
 * The types every test kind and the runner share (appTests/). Types and one pure helper only.
 */

import type { App, RunDeps, RunTarget, StepReport } from '../mcpRunHost.mts';
import type { RunLimits } from '../mcpRunActionPolicy.mts';
import type { ExpectationResult } from './expectations.mts';
import type { TestRow, TestStore } from '../../stores/studioApp/tests.mts';
import type { TwinSession, Unavailable } from '../goLive/twin.mts';

export type Obj = Record<string, unknown>;

/**
 * The outcome of one test. `infra`: a limit or the time budget cut the run short (it names the
 * variable); it is never a pass. `error`: the test itself is broken or stale, or it tried to
 * reach outside Bee Flow, or a step it needs has no mocked answer.
 */
export type TestStatus = 'passed' | 'failed' | 'error' | 'infra' | 'not_run';
export const MAX_FILTER = 50;
export const TEST_STATUSES: readonly TestStatus[] = Object.freeze(['passed', 'failed', 'error', 'infra', 'not_run']);

/** How much a test says: only a confirmed intent counts as coverage (./coverage.mts). */
export type Coverage = 'confirmed' | 'unconfirmed' | 'characterisation' | 'smoke';

export type TestReport = {
    id: string; kind: string; target: Obj; name: string; status: TestStatus; wasStatus: string | null;
    revision: number; coverage: Coverage; free: boolean; ms: number;
    failures: ExpectationResult[]; steps?: StepReport[]; stepsTruncated?: boolean; stopped?: string; notes?: string[];
    error?: string; code?: string; _fixHint?: string;
    /** The run-log row of this test run (app_get_run, the run detail). */
    runId?: string;
    /** The first run hit a limit and the test ran once more. */
    retried?: boolean;
    /** What the run recorded instead of doing it: counts only. */
    captured?: { sent: number; effects: number; wouldWrite: number };
    /** What the run read and wrote, kept on a passed test (the touch set). */
    touch?: Obj;
};

export type TestDeps = {
    run: RunDeps;
    release?: import('../goLive/release.mts').ReleaseDeps;
    /** A pending publication checks its requested audience, never an audience from the test request body. */
    checkScope?: import('../goLive/release.mts').Scope;
    store: () => TestStore;
    history?: () => import('../../stores/studioApp/testRuns.mts').TestRunStore;
    /** Local to a single builder proposal, never a request option or a stored test property. */
    recordProposalResult?: (report: TestReport) => void;
    failedDraftControl?: (row: TestRow) => { index: number; release: string } | undefined;
    audit: (event: string, entry: Obj, app: App, userId: string) => Promise<void>;
    /** Told after each test of a round: how many are done of how many (the check's progress). */
    onProgress?: (done: number, total: number) => void;
    /**
     * The app's test twin for a round (goLive/twin.mts openTwin): the tests write, read and fire
     * triggers there. Absent: no twin (a test records what it would write).
     */
    twin?: (app: App, def: Obj, model: unknown) => Promise<{ session: TwinSession } | { unavailable: Unavailable }>;
};

/** What one call of the runner shares between its tests. */
export type RunCtx = {
    target: RunTarget; userId: string; deps: TestDeps; limits: RunLimits; startedAt: number; tier?: string;
    /** The twin this round writes in; null when there is none (then `twinUnavailable` says why, or no twin was asked). */
    twin?: TwinSession | null;
    twinUnavailable?: Unavailable | null;
};

/** A checked spec: what is stored, and what the caller is told about it. */
export type CheckedSpec = { name: string; spec: Obj; mockPaths: string[]; hints: string[] };
export type SpecProblem = { error: string; _fixHint?: string; key?: string; values?: Record<string, string | number> };

/** One kind of test (./kinds.mts lists them; each is a file under ./kinds/). */
export type TestKind = {
    kind: string;
    /** The parts a spec of this kind has: a spec with any other key is refused by name. */
    specKeys: readonly string[];
    /** The target from tool or REST arguments (`target`, or the kind's own shorthand such as actionId). */
    readTarget(args: Obj): { target: Obj; targetKey: string } | SpecProblem;
    /** One line for lists: what the test is about, in English and as a key with values for the editor. */
    describe(target: Obj, def: Obj): { text: string; key: string; values: Record<string, string> };
    /** The spec checked against the app as it is now; a target that is gone is a problem with a hint. */
    check(def: Obj, target: Obj, args: Obj): CheckedSpec | SpecProblem;
    /** True when the spec only checks that the run ends without an error. */
    isSmoke(spec: Obj): boolean;
    /** The expectation paths of a spec, for the rule that the AI never loosens a test. */
    expectations(spec: Obj): Array<{ path: string; op: string; value?: unknown }>;
    /**
     * What else of a saved spec `next` changes, beyond the expectations: the parts the AI may not
     * touch on a saved test because a change there can make a failing expectation pass (its input,
     * an answer it relies on). Empty when `next` only adds.
     */
    changedParts(def: Obj, target: Obj, saved: Obj, next: Obj): string[];
    /**
     * A stored spec as it runs against the app now: what the kind pinned when it was saved (a step
     * named by its stable id) read back as the current path. Absent: the stored spec is what runs.
     */
    asRun?(def: Obj, target: Obj, spec: Obj): Obj;
    /**
     * True when a test of this kind reads and writes nothing of the app (a code component drawn
     * against the fake broker): it runs outside the test twin, needs none, and anyone who may edit
     * the app runs it on every engine. Absent: the test runs in the twin.
     */
    outsideTwin?: true;
    /**
     * True when a test of this kind reads or writes the raw rows of the warehouse (appStudio/layerReadRole.mts: a raw
     * table is the owner's alone): only the owner of the app writes, lists, reads and runs it.
     */
    ownerOnly?: true;
    /**
     * Why tests of this kind may not be written into an app of this organisation now (a switch that
     * is off), or null. Absent: always allowed. Asked by every write: the tool, the Tests view, an import.
     */
    refusal?(orgId: string | null): Promise<string | null>;
    run(c: RunCtx, t: TestRow): Promise<TestReport>;
};

export function statusRank(s: TestStatus): number {
    return { failed: 4, error: 3, infra: 2, not_run: 1, passed: 0 }[s];
}
