/**
 * The tests of an app: list, write, confirm, remove and run them, for every kind in ./kinds.mts.
 * Stored in their own table (stores/studioApp/tests.mts) with a revision per save, never in the
 * definition. The tools (app_list_tests, app_upsert_test with its alias app_save_test,
 * app_run_tests), the REST routes of the Tests tab (routes/studioApps/tests.mts) and the AI
 * builder all come through here.
 *
 *   - list, write: whoever may edit the app (canWriteStudioApp).
 *   - who wrote it: a person (the Tests tab) or the AI (tools, MCP). The AI never removes a test
 *     and never changes or drops an expectation of a saved test: that is a proposal a person
 *     confirms (app_propose_expectation). Nor does it change a saved test's scope, a saved mock
 *     answer or a confirmed intent. It may add expectations and mocks.
 *   - confirm, remove: a person, through the Tests tab only.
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

import { createRequire } from 'node:module';
import { defaultDeps, takeCallBudgets } from '../mcpRunAction.mts';
import type { App, RunTarget } from '../mcpRunAction.mts';
import { isObject, limitText, runLimits } from '../mcpRunActionPolicy.mts';
import type { RunLimits } from '../mcpRunActionPolicy.mts';
import { readTestName, writeArgsProblem } from './testSpec.mts';
import { TEST_KIND_NAMES, testKindOf } from './kinds.mts';
import { actionCoverageOf, testSummary } from './testSummary.mts';
import { actionsForForm } from './kinds/action.mts';
import { componentsForForm } from './kinds/component.mts';
import { dataCoverageOf, dataForForm, ownerOnlyRefusal } from './kinds/dataForm.mts';
import { personasForForm, screensForForm } from './kinds/screen.mts';
import { TEST_STATUSES } from './testTypes.mts';
import type { Obj, RunCtx, TestDeps, TestKind, TestReport, TestStatus } from './testTypes.mts';
import { explainFailures, partsOf, summarise, verdictOf } from './roundReport.mts';
import { loosenRefusal } from './loosening.mts';
import { tierLimits, touchedTests } from './roundTier.mts';
import { needsTwin, placeOf, runInTwin, twinOfRound, twinRefusal } from './runRound.mts';
import { tableCheckLines } from '../goLive/tableChecks.mts';
import { triggerFindings } from '../triggers/triggerFindings.mts';
import type { TestRow, TestStore } from '../../stores/studioApp/tests.mts';

export type { TestDeps, TestReport, TestStatus } from './testTypes.mts';
export { verdictOf } from './roundReport.mts';
export { loosenedBy } from './loosening.mts';

const nodeRequire = createRequire(import.meta.url);

const MAX_FILTER = 50;
const MAX_INTENT = 300;

export type Actor = 'person' | 'ai';

function limitsOf(deps: TestDeps): RunLimits {
    return { ...runLimits(), ...deps.run.limits() };
}

/** The app when this user may edit it, or the refusal (404: a stranger learns nothing). */
export async function editableApp(deps: TestDeps, appId: string, userId: string): Promise<App | { error: string; status?: number }> {
    let app: App | null = null;
    try { app = await deps.run.getApp(appId); } catch { app = null; }
    if (!app || !deps.run.canWrite(app, userId)) {
        return { error: `App "${appId}" not found, or this user cannot edit it.`, status: 404 };
    }
    return app;
}

const defOf = (app: App): Obj => (isObject(app.definition) ? app.definition : {});

function readFilter(raw: unknown, name: string): string[] | { error: string } | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string')) return { error: `${name} must be a list of strings.` };
    if (raw.length > MAX_FILTER) return { error: `${name} has ${raw.length} entries; at most ${MAX_FILTER}.` };
    return raw as string[];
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

/** app_list_tests: the app's tests with status, revision and coverage, and the actions without a confirmed test. */
export async function listTests(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: 'app_list_tests needs an appId.' };
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    if (a.kind !== undefined && !testKindOf(a.kind)) return { error: `kind must be one of ${TEST_KIND_NAMES.join(', ')}.` };
    if (a.status !== undefined && !TEST_STATUSES.includes(a.status as TestStatus)) return { error: `status must be one of ${TEST_STATUSES.join(', ')}.` };
    const def = defOf(app);
    const all = await deps.store().listTests(app.id);
    let model: unknown = null;
    try { model = (await deps.run.getDataModel(app.id, app.userId) as { model?: unknown } | null)?.model ?? null; } catch { model = null; }
    // A test over raw rows is the owner's: another editor of the app does not see it (./kinds/dataForm.mts).
    const rows = all.filter((t) => (a.kind === undefined || t.kind === a.kind) && (a.status === undefined || (t.lastStatus ?? 'not_run') === a.status) && !ownerOnlyRefusal(t.kind, app, userId));
    const tests = rows.map((t) => testSummary(t, def));
    // `actions`: what the form offers per action; `components`: the code components a component test can draw.
    return {
        ok: true, tests, coverage: { actions: actionCoverageOf(def, all), data: dataCoverageOf(model, all, app, userId) }, kinds: TEST_KIND_NAMES, actions: actionsForForm(def), components: componentsForForm(def, model),
        // What a data test can be about (./kinds/dataForm.mts); what a screen test's form offers (screens with their nodes, personas).
        data: dataForForm(model, app, userId), screens: screensForForm(def), personas: await personasForForm(app.id),
        // What the draft's record triggers say about each other (triggers/triggerFindings.mts); how the last refresh of each table with checks ended (a line of its own).
        triggerFindings: triggerFindings(def, model), checks: await tableCheckLines(app, model),
    };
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

/**
 * app_upsert_test (and the Tests tab): insert or replace one test. `actor` says who writes it;
 * the AI cannot drop or change a saved expectation (it proposes that with app_propose_expectation).
 */
export async function upsertTest(args: unknown, userId: string, deps: TestDeps = defaultTestDeps(), actor: Actor = 'ai'): Promise<UpsertResult> {
    const a = isObject(args) ? args : {};
    const head = readWriteHead(a);
    if ('error' in head) return head;
    const { kind } = head;
    const app = await editableApp(deps, head.appId, userId);
    if ('error' in app) return app;
    // A kind behind a switch (component: code components) is not written while the switch is off.
    const refused = kind.refusal ? await kind.refusal(app.organizationId ?? null) : null;
    if (refused) return { error: refused };
    const notOwner = ownerOnlyRefusal(kind.kind, app, userId);
    if (notOwner) return notOwner;
    const target = kind.readTarget(a);
    if ('error' in target) return target;
    const intent = readIntent(a.intent);
    if (intent !== null && typeof intent === 'object') return intent;
    // A part the write does not know is refused by name: dropped, the test would check less than it seems.
    const extra = writeArgsProblem(a, kind.specKeys);
    if (extra) return extra;
    const spec = isObject(a.spec) ? { ...a.spec, name: a.name } : a;
    const checked = kind.check(defOf(app), target.target, spec);
    if ('error' in checked) return checked;

    const store = deps.store();
    const [existing] = await store.listTests(app.id, { kinds: [kind.kind], targetKeys: [target.targetKey], names: [checked.name] });
    const loosened = existing && actor === 'ai' ? loosenRefusal(kind, existing, {
        def: defOf(app), target: target.target, name: checked.name, spec: checked.spec, intent: typeof intent === 'string' ? intent : null,
    }) : null;
    if (loosened) return loosened;
    const capped = await capRefusal(deps, app, existing ?? null);
    if (capped) return capped;
    const saved = await store.upsertTest(app.id, {
        kind: kind.kind, target: target.target, targetKey: target.targetKey, name: checked.name, spec: checked.spec,
        intent: typeof intent === 'string' ? intent : null, origin: originOf(existing, actor, a), userId,
    });
    const test = await confirmedOnSave(store, app.id, saved.test, actor === 'person' && a.confirm === true, userId);
    await deps.audit('studio_app_test_saved', {
        kind: kind.kind, actor, created: saved.created, revision: test.revision, expectCount: kind.expectations(checked.spec).length, mockCount: checked.mockPaths.length,
    }, app, userId);
    return {
        ok: true, saved: savedWord(saved),
        test: { ...testSummary(test, defOf(app)), mockPaths: checked.mockPaths },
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
    return (await store.confirmTest(appId, test.id, userId, test.intent)) ?? test;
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
    const intent = readIntent(rawIntent);
    if (intent !== null && typeof intent === 'object') return intent;
    const store = deps.store();
    const current = await store.getTest(app.id, testId);
    if (!current) return { error: 'Test not found.', status: 404 };
    const notOwner = ownerOnlyRefusal(current.kind, app, userId);
    if (notOwner) return notOwner;
    const sentence = intent ?? current.intent;
    if (!sentence) return { error: 'Confirming a test needs one sentence of what it is for (intent).' };
    const test = await store.confirmTest(app.id, testId, userId, sentence);
    if (!test) return { error: 'Test not found.', status: 404 };
    await deps.audit('studio_app_test_confirmed', { kind: test.kind, revision: test.revision }, app, userId);
    return { ok: true, test: testSummary(test, defOf(app)) };
}

/** The Tests tab: a person removes a test (the AI cannot). */
export async function removeTest(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const existing = await deps.store().getTest(app.id, testId);
    const notOwner = existing ? ownerOnlyRefusal(existing.kind, app, userId) : null;
    if (notOwner) return notOwner;
    const removed = await deps.store().deleteTest(app.id, testId);
    if (!removed) return { error: 'Test not found.', status: 404 };
    await deps.audit('studio_app_test_removed', { removed: 1 }, app, userId);
    return { ok: true, removed: true, total: await deps.store().countTests(app.id) };
}

/** One test with its revisions, for the detail panel. */
export async function readTest(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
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
    return { ok: true, test: { ...testSummary(test, defOf(app)), spec }, revisions: await store.listRevisions(app.id, testId) };
}

// ── Running ─────────────────────────────────────────────────────────────────

const TIERS = ['fast', 'full'];

// A builder auto-check is pinned to one revision. User-supplied names cannot broaden it.
type ComponentRevision = Pick<TestRow, 'id' | 'revision'>;
type RunArgs = { appId: string; tier: string; only?: string[]; actionIds?: string[]; names?: string[] };

/** The arguments of a round, checked before the app is read. */
function readRunArgs(a: Obj): RunArgs | { error: string } {
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: 'app_run_tests needs an appId.' };
    const tier = a.tier === undefined ? 'fast' : String(a.tier);
    if (!TIERS.includes(tier)) return { error: `tier must be one of ${TIERS.join(', ')}.` };
    const out: RunArgs = { appId, tier };
    for (const name of ['only', 'actionIds', 'names'] as const) {
        const f = readFilter(a[name], name);
        if (f && 'error' in f) return f;
        if (f) out[name] = f;
    }
    return out;
}

/**
 * The tests a round runs: narrowed in the query by actions and names, then by `only` (ids or
 * names); the fast round runs those a change touches. `untouched`: the tests it left out for that.
 */
async function testsOfRound(store: TestStore, app: App, r: RunArgs, component?: ComponentRevision): Promise<{ list: TestRow[]; untouched: number }> {
    const all = await store.listTests(app.id, {
        ...(r.actionIds ? { kinds: ['action'], targetKeys: r.actionIds } : {}),
        ...(r.names ? { names: r.names } : {}),
    });
    if (component) return { list: all.filter(t => t.kind === 'component' && t.id === component.id && t.revision === component.revision), untouched: 0 };
    const wanted = r.only ? new Set(r.only) : null;
    if (wanted) return { list: all.filter((t) => wanted.has(t.id) || wanted.has(t.name)), untouched: 0 };
    if (r.tier !== 'fast' || r.actionIds || r.names) return { list: all, untouched: 0 };
    const touched = await touchedTests(app, all);
    return { list: touched, untouched: all.length - touched.length };
}

/** Why a round ran nothing: no test at all, or none that a change since the last publication touches. */
export function emptyNote(untouched: number): string {
    if (!untouched) return 'No tests match. Write one with app_upsert_test.';
    return `No test touches a change since the last publication (${untouched} ${untouched === 1 ? 'test exists' : 'tests exist'}); nothing to run. Run tier "full" to run every test; do not write new ones for this.`;
}

/** The app a round reads once: its draft and data model, for whoever may edit it. */
async function loadTestTarget(deps: TestDeps, appId: string, userId: string): Promise<RunTarget | { error: string; status?: number }> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    let model: unknown = null;
    try { model = (await deps.run.getDataModel(app.id, app.userId) as { model?: unknown } | null)?.model ?? null; } catch { model = null; }
    return { app, def: defOf(app), model };
}

export async function runTests(args: unknown, userId: string, deps: TestDeps = defaultTestDeps(), component?: ComponentRevision): Promise<Obj> {
    const r = readRunArgs(isObject(args) ? args : {});
    if ('error' in r) return r;
    const { tier } = r;

    const target = await loadTestTarget(deps, r.appId, userId);
    if ('error' in target) return target;
    const refused = takeCallBudgets(deps.run, userId, false, 'app_run_tests');
    if (refused) return refused;

    const store = deps.store();
    const { list, untouched } = await testsOfRound(store, target.app, r, component);
    // A round of only code component tests reads nothing of the app: no twin, and anyone who may edit runs it.
    const inTwin = needsTwin(list);
    const twin = await twinOfRound(deps, target, inTwin);
    const refusal = twinRefusal(twin, inTwin && target.app.userId !== userId);
    if (refusal) return refusal;
    // Local code is bounded by the round, each walk and each sandbox.
    // Charge its first execution once per round, including a refusal. A
    // fully mocked round remains free. Never cache across separate calls.
    let admitted: boolean | undefined;
    const run = { ...deps.run, takeCodeBudget: () => (admitted ??= deps.run.takeBudget(userId, deps.run.now())) };
    const c: RunCtx = { target, userId, deps: { ...deps, run }, limits: tierLimits(limitsOf(deps), tier), startedAt: deps.run.now(), tier, ...twin };
    const tests = await runInTwin(c, list);
    const ran = tests.filter((t) => t.status !== 'not_run').map((t) => ({ id: t.id, status: t.status, runId: t.runId ?? null, touch: t.touch }));
    await store.recordTestStatuses(target.app.id, ran);
    const summary = summarise(tests);
    const verdict = list.length ? verdictOf(tests) : 'not_run';
    // The coverage as it stands after this round, so the Tests tab shows it without reading the list again.
    const coverage = { actions: actionCoverageOf(target.def, await store.listTests(target.app.id)) };
    await deps.audit('studio_app_tests_run', { tier, ...summary, free: tests.filter((t) => t.status !== 'not_run' && t.free).length }, target.app, userId);
    return {
        ok: verdict === 'passed',
        verdict, tier,
        ...(typeof target.app.definitionVersion === 'number' ? { definitionVersion: target.app.definitionVersion } : {}),
        summary, parts: partsOf(tests), failures: explainFailures(tests), tests, coverage,
        // How the last refresh of each model table with checks ended: a line of its own, never part of the verdict.
        checks: await tableCheckLines(target.app, target.model),
        ...placeOf(twin),
        ...(list.length ? {} : { note: emptyNote(untouched) }),
    };
}

// ── Defaults ────────────────────────────────────────────────────────────────

let storeSingleton: TestStore | null = null;

/** STUDIO_APP_TEST_REVISIONS: saves kept per test (default 50, 0 = every one). */
export function testRevisionsMax(): number {
    const { envInt } = nodeRequire('../../utils/envNumber.mts') as typeof import('../../utils/envNumber.mts');
    return envInt('STUDIO_APP_TEST_REVISIONS', 50, { min: 0 });
}

/** The test store on the server's database. */
export function defaultStore(): TestStore {
    if (!storeSingleton) {
        const { makeTestStore } = nodeRequire('../../stores/studioApp/tests.mts') as typeof import('../../stores/studioApp/tests.mts');
        storeSingleton = makeTestStore(
            { query: (sql, params) => nodeRequire('../../db').run(sql, params) },
            { ready: () => nodeRequire('../../stores/studioAppStore').ready, revisionsMax: testRevisionsMax },
        );
    }
    return storeSingleton;
}

export function defaultTestDeps(): TestDeps {
    return {
        run: defaultDeps(),
        store: defaultStore,
        twin: (app, def, model) => (nodeRequire('../goLive/twin.mts') as typeof import('../goLive/twin.mts')).openTwin(app, def, model),
        audit: async (event, entry, app, userId) => {
            try {
                await nodeRequire('../../stores/userStore').logAccessAudit(
                    event, 'studio_app', app.id, userId, null, { appName: app.name || null, ...entry }, app.organizationId || null,
                );
            } catch (e) {
                nodeRequire('../../telemetry/log').warn(`[studio-tests] could not record ${event}: ${(e as Error)?.message}`);
            }
        },
    };
}
