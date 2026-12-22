/**
 * The tests of an app: list, write, confirm, remove and run them, for every kind in ./kinds.mts.
 * Stored in their own table (stores/studioApp/tests.mts) with a revision per save, never in the
 * definition. The tools (app_list_tests, app_upsert_test with its alias app_save_test,
 * app_run_tests), the REST routes of the Tests tab (routes/studioApps/tests.mts) and the AI
 * builder all come through here.
 *
 *   - list, write: whoever may edit the app (canWriteStudioApp).
 *   - who wrote it: a person (the Tests tab) or the AI (tools, MCP). The builder never removes a test
 *     and never changes or drops an expectation of a saved test: that is a proposal a person
 *     confirms (app_propose_expectation). Nor does it change a saved test's scope, a saved mock
 *     answer or a confirmed intent. It may add expectations and mocks.
 *   - confirm: the Tests tab. Remove by id: the Tests tab and the separate destructive MCP tool.
 *   - run: in the app's test twin (goLive/twin.mts), whoever may edit the app: nothing in a run
 *     acts as the owner there (the run is the twin's own owner, a persona, or a visitor), its
 *     reads see the test data and its writes stay in the twin. Without a twin (the SQLite
 *     engine, a data model the twin cannot hold) a run acts as the owner and reads the app's
 *     rows, so then only the owner runs it. One draft read per call, so every test sees the same
 *     definitionVersion; the free window is taken once. Each test runs in a test world: nothing in
 *     it reaches outside Bee Flow (kinds/action.mts).
 *   - caps (env, 0 = unlimited): STUDIO_APP_TESTS_MAX tests per app, STUDIO_MCP_RUN_TESTS_MAX
 *     tests per call, STUDIO_APP_GOLIVE_FAST_BUDGET_MS for the whole call of the fast round (its
 *     older name STUDIO_MCP_RUN_TESTS_BUDGET_MS still counts when only that one is set). A test
 *     beyond a cap is reported not_run, naming the variable.
 *   - audit rows carry counts only, never a test's scope, mock or values.
 */

import { defaultTestDeps } from './testRuntime.mts';
export { defaultTestDeps, defaultStore, testRevisionsMax } from './testRuntime.mts';
import { keepRound } from './roundHistory.mts';
import { randomUUID } from 'node:crypto';
import { withRoundBudget } from '../mcpRunHost.mts';
import { takeCallBudgets } from '../mcpRunAction.mts';
import type { App } from '../mcpRunAction.mts';
import { type TestTarget, defOf, editableApp, loadTestTarget, stillCurrent, summaryNow, testTarget } from './testRelease.mts';
export { editableApp } from './testRelease.mts';
import { isObject, limitText, runLimits } from '../mcpRunActionPolicy.mts';
import type { RunLimits } from '../mcpRunActionPolicy.mts';
import { readTestName, writeArgsProblem } from './testSpec.mts';
import { TEST_KIND_NAMES, testKindOf } from './kinds.mts';
import { actionCoverageOf } from './testSummary.mts';
import { ownerOnlyRefusal } from './kinds/dataForm.mts';
import type { Obj, RunCtx, TestDeps, TestKind, TestReport } from './testTypes.mts';
import { diagnostics, partsOf, resultOf, summarise, verdictOf } from './roundReport.mts';
import { loosenRefusal } from './loosening.mts';
import { tierLimits } from './roundTier.mts';
import { readRunArgs, testsOfRound, testsChanged, type CheckSelection, type Selected, type RunArgs } from './selection.mts';
import { needsTwin, placeOf, runInTwin, twinOfRound, twinRefusal } from './runRound.mts';
import { listSavedTests } from './testList.mts';
import { tableCheckLines } from '../goLive/tableChecks.mts';
import { TestEditConflict, type TestRow, type TestStore } from '../../stores/studioApp/tests.mts';

export type { TestDeps, TestReport, TestStatus } from './testTypes.mts';
export { verdictOf } from './roundReport.mts';
export { loosenedBy } from './loosening.mts';

const MAX_INTENT = 300;

export type Actor = 'person' | 'ai';

function limitsOf(deps: TestDeps): RunLimits {
    return { ...runLimits(), ...deps.run.limits() };
}

/** What a test is for: one line of at most MAX_INTENT characters, or null. */
export function readIntent(raw: unknown): string | null | { error: string } {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string') return { error: 'intent must be one sentence of text.' };
    const intent = raw.trim();
    if (intent.length > MAX_INTENT) return { error: `intent is ${intent.length} characters; at most ${MAX_INTENT}.` };
    if (/[\r\n]/.test(intent)) return { error: 'intent must be one line.' };
    return intent || null;
}

export async function listTests(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    return listSavedTests(isObject(args) ? args : {}, userId, deps);
}

async function capRefusal(deps: TestDeps, app: App, existing: TestRow | null): Promise<{ error: string; _fixHint: string } | null> {
    const limits = limitsOf(deps);
    if (!limits.testsPerApp || existing) return null;
    const total = await deps.store().countTests(app.id);
    if (total < limits.testsPerApp) return null;
    return {
        error: `This app already has ${total} tests, the most it may have (${limitText(limits, 'testsPerApp')}).`,
        _fixHint: 'Replace a test by saving under its name, or ask a person to remove tests in the Tests tab.',
    };
}

export type UpsertResult = Obj;

/** The app id and the kind a write names, before the app is read. */
function readWriteHead(a: Obj): { appId: string; kind: TestKind } | { error: string } {
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: 'Saving a test needs an appId.' };
    const kind = testKindOf(a.kind ?? 'action');
    if (!kind) return { error: `kind must be one of ${TEST_KIND_NAMES.join(', ')}.` };
    return { appId, kind };
}

async function failedControlFor(app: App, deps: TestDeps, row: TestRow) {
    const failure = deps.failedDraftControl?.(row);
    if (!failure) return;
    const target = await testTarget(deps, app);
    return !('error' in target) && target.releaseId === failure.release ? failure.index : undefined;
}

async function prepareWrite(a: Obj, userId: string, deps: TestDeps) {
    const head = readWriteHead(a);
    if ('error' in head) return { problem: head };
    const { kind } = head;
    const app = await editableApp(deps, head.appId, userId);
    if ('error' in app) return { problem: app };
    // A kind behind a switch (component: code components) is not written while the switch is off.
    const refused = kind.refusal ? await kind.refusal(app.organizationId ?? null) : null;
    if (refused) return { problem: { error: refused } };
    const notOwner = ownerOnlyRefusal(kind.kind, app, userId);
    if (notOwner) return { problem: notOwner };
    const target = kind.readTarget(a);
    if ('error' in target) return { problem: target };
    const intent = readIntent(a.intent);
    if (intent !== null && typeof intent === 'object') return { problem: intent };
    // A part the write does not know is refused by name: dropped, the test would check less than it seems.
    const extra = writeArgsProblem(a, kind.specKeys);
    if (extra) return { problem: extra };
    const spec = isObject(a.spec) ? { ...a.spec, name: a.name } : a;
    const checked = kind.check(defOf(app), target.target, spec);
    if ('error' in checked) return { problem: checked };

    return { kind, app, checked, target, intent };
}

/** Only a person's explicit revision can clear the purpose. Omitted values and AI saves preserve it. */
function clearsIntent(actor: Actor, testId: string | undefined, args: Obj): boolean {
    return actor === 'person' && !!testId && args.intent === null;
}

/**
 * app_upsert_test (and the Tests tab): insert or replace one test. `actor` says who writes it;
 * the AI cannot drop or change a saved expectation (it proposes that with app_propose_expectation).
 */
export async function upsertTest(args: unknown, userId: string, deps: TestDeps = defaultTestDeps(), actor: Actor = 'ai', testId?: string): Promise<UpsertResult> {
    const a = isObject(args) ? args : {};
    const prepared = await prepareWrite(a, userId, deps);
    if (prepared.problem) return prepared.problem;
    const { kind, app, checked, target, intent } = prepared;
    const store = deps.store();
    const [existing] = await store.listTests(app.id, { kinds: [kind.kind], targetKeys: [target.targetKey], names: [checked.name] });
    if (changedSinceRead(existing, a.expectRevision, testId)) return editConflict();
    const loosened = existing && actor === 'ai' ? loosenRefusal(kind, existing, {
        def: defOf(app), target: target.target, name: checked.name, spec: checked.spec, intent,
    }, await failedControlFor(app, deps, existing)) : null;
    if (loosened) return loosened;
    const capped = await capRefusal(deps, app, existing ?? null);
    if (capped) return capped;
    const saved = await store.upsertTest(app.id, {
        kind: kind.kind, target: target.target, targetKey: target.targetKey, name: checked.name, spec: checked.spec,
        intent, origin: originOf(existing, actor, a), userId,
        clearIntent: clearsIntent(actor, testId, a),
    }, existing ?? null).catch((err: unknown) => {
        if (err instanceof TestEditConflict) return null;
        throw err;
    });
    if (!saved) return editConflict();
    const test = await confirmedOnSave(store, app.id, saved.test, actor === 'person' && a.confirm === true, userId);
    await deps.audit('studio_app_test_saved', {
        kind: kind.kind, actor, created: saved.created, revision: test.revision, expectCount: kind.expectations(checked.spec).length, mockCount: checked.mockPaths.length,
    }, app, userId);
    return {
        ok: true, saved: savedWord(saved), definitionVersion: app.definitionVersion,
        test: { ...await summaryNow(test, app, deps), mockPaths: checked.mockPaths },
        total: await store.countTests(app.id),
        hints: checked.hints,
    };
}

/** Who a test comes from: kept from the saved test, else the writer (an AI write may say it characterises). */
function originOf(existing: TestRow | undefined, actor: Actor, a: Obj): TestRow['origin'] {
    if (existing) return existing.origin;
    if (actor === 'person') return 'person';
    return a.characterise === true ? 'characterise' : 'ai';
}

/** A person who saves with confirm: true confirms the intent in the same go. */
async function confirmedOnSave(store: TestStore, appId: string, test: TestRow, confirm: boolean, userId: string): Promise<TestRow> {
    if (!confirm || !test.intent) return test;
    return (await store.confirmTest(appId, test.id, userId, test.intent, test.revision)) ?? test;
}

function savedWord(saved: { created: boolean; revisionAdded: boolean }): string {
    if (saved.created) return 'created';
    return saved.revisionAdded ? 'updated' : 'unchanged';
}

/** app_save_test, the older name of app_upsert_test for action tests. It never removes a test. */
export async function saveTest(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    if (a.remove === true) {
        return { error: 'A test is removed by a person, in the Tests tab of the editor.', _fixHint: 'Leave the test; if it no longer fits, say so in your answer.' };
    }
    const named = readTestName(a.name);
    if ('error' in named) return named;
    return upsertTest({ ...a, kind: 'action', target: { actionId: a.actionId } }, userId, deps, 'ai');
}

/** The Tests tab: a person confirms what a test is for. */
export async function confirmTest(appId: string, testId: string, rawIntent: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const request = isObject(rawIntent) ? rawIntent : { intent: rawIntent };
    const intent = readIntent(request.intent);
    if (intent !== null && typeof intent === 'object') return intent;
    const store = deps.store();
    const current = await store.getTest(app.id, testId);
    if (!current) return { error: 'Test not found.', status: 404 };
    const notOwner = ownerOnlyRefusal(current.kind, app, userId);
    if (notOwner) return notOwner;
    if (changedSinceRead(current, request.expectRevision)) return editConflict();
    const sentence = intent ?? current.intent;
    if (!sentence) return { error: 'Confirming a test needs one sentence of what it is for (intent).' };
    const test = await store.confirmTest(app.id, testId, userId, sentence, current.revision);
    if (!test) return editConflict();
    await deps.audit('studio_app_test_confirmed', { kind: test.kind, revision: test.revision }, app, userId);
    return { ok: true, test: await summaryNow(test, app, deps) };
}

function changedSinceRead(existing: TestRow | undefined, revision: unknown, id?: string): boolean {
    if (id && existing?.id !== id) return true;
    return revision !== undefined && (existing?.revision ?? 0) !== revision;
}

function editConflict() {
    return {
        error: 'This test changed. Read the current test before trying again.', status: 409,
        code: 'test_changed', key: 'studio_tests.test_changed', _fixHint: 'Read app_list_tests and app_get_test again before editing.',
    };
}

/** One active test, always scoped to the app. A concurrent edit must never be deleted by mistake. */
export async function removeTest(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps(), expectRevision?: number): Promise<Obj> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const store = deps.store();
    const existing = await store.getTest(app.id, testId);
    if (!existing) return { error: 'Test not found.', status: 404, code: 'test_not_found' };
    const notOwner = ownerOnlyRefusal(existing.kind, app, userId);
    if (notOwner) return notOwner;
    const { id, name, revision, kind } = existing;
    if (expectRevision !== undefined && revision !== expectRevision) return editConflict();
    if (!await store.deleteTest(app.id, testId, existing)) return editConflict();
    await deps.audit('studio_app_test_removed', { removed: 1, kind, revision }, app, userId);
    return { ok: true, removed: true, test: { id, name, revision, kind }, total: await store.countTests(app.id) };
}

/** One test with its revisions, for the detail panel. */
export async function readTest(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps(), history = true): Promise<Obj> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const store = deps.store();
    const test = await store.getTest(app.id, testId);
    if (!test) return { error: 'Test not found.', status: 404 };
    const notOwner = ownerOnlyRefusal(test.kind, app, userId);
    if (notOwner) return notOwner;
    // The spec as it runs now: a step pinned by its stable id reads as its current path.
    const kind = testKindOf(test.kind);
    const spec = kind?.asRun ? kind.asRun(defOf(app), test.target, test.spec) : test.spec;
    return { ok: true, test: { ...await summaryNow(test, app, deps), spec }, ...(history ? { revisions: await store.listRevisions(app.id, testId) } : {}) };
}

// ── Running ─────────────────────────────────────────────────────────────────

/** Why a round ran nothing: no test at all, or none that a change since the last publication touches. */
export function emptyNote(untouched: number): string {
    if (!untouched) return 'No tests match. Write one with app_upsert_test.';
    return `No test touches a change since the last publication (${untouched} ${untouched === 1 ? 'test exists' : 'tests exist'}); nothing to run. Run tier "full" to run every test; do not write new ones for this.`;
}

/** A save or deletion may race a round even if its definition and fixtures are unchanged. */
async function recordResults(store: TestStore, appId: string, release: string, tests: TestReport[],
    { whole, check, roundId }: { whole: boolean; check: TestRow[]; roundId: string }): Promise<TestRow[] | null> {
    const ran = tests.filter((t) => t.status !== 'not_run').map((t) => ({
        id: t.id, status: t.status, runId: t.runId ?? null, touch: t.touch, revision: t.revision, release, result: resultOf(t, roundId),
    }));
    const recorded = await store.recordTestStatuses(appId, ran);
    const latest = await store.listTests(appId);
    const revisions = new Map(latest.map(t => [t.id, t.revision]));
    if ((typeof recorded === 'number' && recorded !== ran.length) || (whole && check.length !== latest.length)
        || check.some(t => revisions.get(t.id) !== t.revision)) {
        return null;
    }
    return latest;
}

async function targetForRun(r: RunArgs, userId: string, deps: TestDeps) {
    const target = await loadTestTarget(deps, r.appId, userId);
    if ('error' in target) return target;
    if ((r.expectVersion !== undefined && r.expectVersion !== target.app.definitionVersion)
        || (r.expectReleaseId !== undefined && r.expectReleaseId !== target.releaseId)) {
        return { error: 'The draft or its test inputs changed. No tests were run.', code: 'release_changed', status: 409, _fixHint: 'Read app_list_tests again before retrying.' };
    }
    return target;
}

export async function runTests(args: unknown, userId: string, deps: TestDeps = defaultTestDeps(), pinned?: CheckSelection): Promise<Obj> {
    const r = readRunArgs(isObject(args) ? args : {});
    if ('error' in r) return r;
    const { tier } = r;

    const target = await targetForRun(r, userId, deps);
    if ('error' in target) return target;
    const refused = takeCallBudgets(deps.run, userId, false, 'app_run_tests');
    if (refused) return refused;

    const store = deps.store();
    const all = await store.listTests(target.app.id);
    const selected = await testsOfRound(all, target, r, pinned);
    if ('error' in selected) return selected;
    const { list, mode } = selected;
    // A round of only code component tests reads nothing of the app: no twin, and anyone who may edit runs it.
    const inTwin = needsTwin(list);
    const twin = await twinOfRound(deps, target, inTwin);
    const refusal = twinRefusal(twin, inTwin && target.app.userId !== userId);
    if (refusal) return refusal;
    const c: RunCtx = { target, userId, deps: { ...deps, run: withRoundBudget(deps.run, userId) }, limits: tierLimits(limitsOf(deps), tier), startedAt: deps.run.now(), tier, ...twin };
    const tests = await runInTwin(c, list);
    if (!await stillCurrent(target, deps, userId)) {
        return { error: 'The app or its test inputs changed during this run. Run the tests again.', status: 409, code: 'release_changed', key: 'studio_release.run_changed' };
    }
    const whole = mode === 'fast' || mode === 'full';
    const roundId = randomUUID();
    const latest = await recordResults(store, target.app.id, target.releaseId, tests, { roundId, whole, check: whole ? all : list });
    if (!latest) return testsChanged();
    if (deps.recordProposalResult) tests.forEach(deps.recordProposalResult);
    const summary = summarise(tests);
    const free = tests.filter(t => t.status !== 'not_run' && t.free).length;
    await deps.audit('studio_app_tests_run', { tier, ...summary, free }, target.app, userId);
    const answer = await roundAnswer(target, r, selected, { roundId, tests, latest, summary, total: all.length, place: placeOf(twin) });
    return { ...answer, ...await keepRound(deps, target.app.id, answer, tests, c.startedAt) };
}

type RoundOutput = { roundId: string; tests: TestReport[]; latest: TestRow[]; summary: Obj; total: number; place: Obj };

async function roundAnswer(target: TestTarget, r: RunArgs, selected: Selected, out: RoundOutput): Promise<Obj> {
    const { tests, latest, summary, total, place } = out;
    const { mode, untouched, list } = selected;
    const { tier } = r;
    const verdict = list.length ? verdictOf(tests) : 'not_run';
    // The coverage as it stands after this round, so the Tests tab shows it without reading the list again.
    return {
        ok: verdict === 'passed',
        verdict, tier, releaseId: target.releaseId, roundId: out.roundId,
        selection: { mode, total, selected: list.length, omitted: total - list.length },
        ...(typeof target.app.definitionVersion === 'number' ? { definitionVersion: target.app.definitionVersion } : {}),
        summary, parts: partsOf(tests), ...diagnostics(tests, r.compact === true),
        ...(r.compact ? {} : { tests, coverage: { actions: actionCoverageOf(target.def, latest) }, checks: await tableCheckLines(target.app, target.model) }),
        ...place,
        ...(list.length ? {} : { note: mode === 'filtered' ? 'No tests match these filters. Check app_list_tests for the current ids and statuses.' : emptyNote(untouched) }),
    };
}
