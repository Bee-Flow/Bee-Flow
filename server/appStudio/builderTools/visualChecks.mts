/**
 * Studio checks see the proposed definition and tests. A user opening the app
 * or reading its last test result still sees the saved revision. Nothing here
 * may qualify a proposal as a release or publish its results.
 */
import { randomUUID } from 'node:crypto';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import type { TestInput, TestRow, TestStore, TestFilter } from '../../stores/studioApp/tests.mts';
import { visualDraft, type VisualDraft } from '../code/visualDraft.mts';
import { isObject } from '../code/codeComponents.mts';
import { defaultTestDeps, runTests, type TestDeps, type TestReport } from '../appTests/runTests.mts';
import { loadTestTarget } from '../appTests/testRelease.mts';

type Obj = Record<string, unknown>;
type Tests = VisualDraft['tests'];
const keyOf = (t: Pick<TestInput, 'kind' | 'targetKey' | 'name'>) => JSON.stringify([t.kind, t.targetKey, t.name]);
const accepts = (values: string[] | undefined, value: string) => !values?.length || values.includes(value);
const matches = (f: TestFilter, test: TestRow) =>
    accepts(f.ids, test.id) && accepts(f.kinds, test.kind) && accepts(f.targetKeys, test.targetKey) &&
    accepts(f.names, test.name) && accepts(f.statuses, test.lastStatus || 'not_run');

function previewRow(appId: string, id: string, input: TestInput, before: TestRow | null): TestRow {
    const intent = input.intent ?? null;
    const changed = !before || intent !== before.intent ||
        hashDefinition([input.target, input.spec]) !== hashDefinition([before.target, before.spec]);
    return {
        id,
        appId, kind: input.kind, name: input.name, target: input.target, targetKey: input.targetKey,
        spec: input.spec as Obj, revision: (before?.revision ?? 0) + Number(changed), origin: input.origin, intent,
        confirmedBy: intent === before?.intent ? before.confirmedBy : null,
        confirmedAt: intent === before?.intent ? before.confirmedAt : null,
        touch: null, lastStatus: null, lastRunAt: null, lastRunId: null,
        createdBy: before?.createdBy ?? input.userId, updatedBy: input.userId, createdAt: null, updatedAt: null,
    };
}

/** Match the store's revision calculation. The SQL result must match at commit. */
function nextTest(tests: Tests, appId: string, input: TestInput, read: Map<string, TestRow>) {
    const key = keyOf(input);
    const prior = tests.get(key);
    const before = prior ? prior.before : read.get(key) ?? null;
    const intent = input.intent ?? prior?.next.intent ?? before?.intent ?? null;
    const id = before?.id ?? prior?.next.id ?? 'sat_' + randomUUID().replaceAll('-', '');
    const next = previewRow(appId, id, { ...input, intent }, before);
    tests.set(key, { before, next, input: { ...input, intent } });
    return { test: next, created: !before && !prior, revisionAdded: next.revision !== before?.revision };
}

/** The assistant may inspect its own check during this turn. testSummary
 * still hides stale results after another edit. Never mutate the store row. */
function withCheck(draft: VisualDraft, row: TestRow): TestRow {
    const last = draft.checked.get(row.id);
    if (!last?.release || last.revision !== row.revision) return row;
    return { ...row, lastStatus: last.status, lastRelease: { fingerprint: last.release, revision: row.revision } };
}

function testView(draft: VisualDraft, store: TestStore): TestStore {
    const read = new Map<string, TestRow>();
    async function listTests(appId: string, filter: TestFilter = {}) {
        const saved = await store.listTests(appId, filter);
        for (const row of saved) read.set(keyOf(row), row);
        const additions = Array.from(draft.tests.values(), item => item.next).filter(t => t.appId === appId && matches(filter, t));
        return [...saved.filter(t => !draft.tests.has(keyOf(t))), ...additions].map(t => withCheck(draft, t));
    }
    return {
        ...store, listTests,
        countTests: async appId => (await listTests(appId)).length,
        upsertTest: async (appId, input) => {
            const result = nextTest(draft.tests, appId, input, read);
            draft.checked.delete(result.test.id);
            return result;
        },
        recordTestStatuses: async (_id, statuses) => {
            for (const { id, status, revision, release } of statuses) {
                draft.checked.set(id, { revision, release, status });
            }
            return statuses.length;
        },
    };
}

/** The only source for a repair is the renderer's failed step for this
 * revision. The test must have been created in this still-private turn. */
function recordControl(draft: VisualDraft, test: TestReport) {
    if (test.kind !== 'component' || test.status !== 'failed') return;
    const check = draft.checked.get(test.id);
    const reason = test.failures[0]?.reasonMsg;
    if (!check || check.revision !== test.revision) return;
    if (typeof test.target?.component === 'string') check.component = test.target.component;
    if (reason?.key !== 'studio_tests.component_step_failed') return;
    const index = Number(reason.values.n) - 1;
    if (Number.isInteger(index) && index >= 0) check.control = index;
}

function failedControl(draft: VisualDraft, row: TestRow) {
    const item = draft.tests.get(keyOf(row));
    if (!item || item.before !== null || item.next.id !== row.id || row.origin !== 'ai') return;
    const check = draft.checked.get(row.id);
    if (check?.status !== 'failed' || check.revision !== row.revision || !check.release) return;
    return check.control === undefined ? undefined : { index: check.control, release: check.release };
}

export function editableDraftControls(draft: VisualDraft) {
    return Array.from(draft.tests.values()).flatMap(({ next }) => {
        const index = failedControl(draft, next)?.index;
        const run = draft.checked.get(next.id);
        const steps = next.spec.journey;
        if (!run || run.asked || index === undefined || !Array.isArray(steps)) return [];
        const step = steps[index];
        if (!step?.click && !step?.fill) return [];
        run.asked = true;
        return [{ name: next.name, target: next.target, step: index + 1, label: step.click || step.fill }];
    });
}

/** A click can succeed without its promised result appearing. This is a
 * different failure from a bad control label. Ask for a change to the UI
 * and keep the original device, inputs and assertions in the server. */
export function failedDraftResults(draft: VisualDraft) {
    return Array.from(draft.tests.values()).flatMap(({ before, next }) => {
        if (before || next.kind !== 'component' || !Array.isArray(next.spec.journey)) return [];
        const run = draft.checked.get(next.id);
        if (!run || run.asked || run.status !== 'failed' || run.revision !== next.revision) return [];
        run.asked = true;
        return [{
            id: next.id, name: next.name, component: run.component,
            step: run.control === undefined ? undefined : run.control + 1,
            viewport: next.spec.viewport === 'mobile' ? 'mobile' : 'desktop',
        }];
    }).slice(0, 4);
}

export function proposalChecks(wrap: unknown, deps: TestDeps): TestDeps {
    const draft = visualDraft(wrap);
    if (!draft || !isObject(wrap)) return deps;
    const store = testView(draft, deps.store());
    return {
        ...deps, store: () => store,
        recordProposalResult: test => recordControl(draft, test),
        failedDraftControl: row => failedControl(draft, row),
        run: { ...deps.run, getApp: async id => {
            const saved = await deps.run.getApp(id);
            if (!saved || saved.id !== wrap.appId || saved.definitionVersion !== draft.version) return null;
            return { ...saved, definition: wrap.def as Obj };
        } },
        audit: (event, entry, app, userId) => deps.audit(event === 'studio_app_test_saved' ? 'studio_app_test_proposed' : event,
            { ...entry, proposal: true }, app, userId),
    };
}

/** Lock the saved tests, never a proposed revision that does not exist yet. */
function savedRevisions(draft: VisualDraft, rows: TestRow[]) {
    const revisions = new Map<string, number>();
    for (const row of rows) {
        const proposed = draft.tests.get(keyOf(row));
        const saved = proposed ? proposed.before : row;
        if (saved) revisions.set(saved.id, saved.revision);
    }
    return revisions;
}

/** Reuse an isolated check only for the exact release and test revision it
 * exercised. Recheck changed code against saved and proposed tests together. */
export async function verifyVisualTests(wrap: Obj, draft: VisualDraft, deps = defaultTestDeps()) {
    const checks = proposalChecks(wrap, deps);
    const appId = String(wrap.appId), userId = String(wrap.userId);
    const rows = (await checks.store().listTests(appId)).filter(t =>
        t.kind === 'component' || draft.tests.has(keyOf(t)) || draft.checked.has(t.id) || draft.repairIds?.has(t.id));
    const revisions = savedRevisions(draft, rows);
    const components = new Set(rows.filter(t => t.kind === 'component').map(t => t.targetKey));
    const included = new Set(rows.map(t => t.id));
    if ([...draft.checked.keys(), ...(draft.repairIds ?? [])].some(id => !included.has(id))) return { conflict: true };
    if (!rows.length) return { revisions, components };
    const target = await loadTestTarget(checks, appId, userId);
    if ('error' in target) return { conflict: target.status === 404 };
    const passed = (t: TestRow) => {
        const last = draft.checked.get(t.id);
        return last?.status === 'passed' && last.revision === t.revision && last.release === target.releaseId;
    };
    const pending = new Map(rows.filter(t => !passed(t)).map(t => [t.id, t.revision]));
    if (!pending.size) return { revisions, components, passedCount: rows.length };
    const result = await runTests({ appId, tier: 'full' }, userId, checks, { revisions: pending });
    if (result.verdict !== 'passed' || !rows.every(passed)) return { result, conflict: result.status === 409 };
    return { revisions, result, components, passedCount: rows.length };
}

/** Preserve the checks already in the app. No test contents or observed values
 * need to be replayed for the assistant to rerun the affected controls. */
export function failedSavedChecks(draft: VisualDraft) {
    const privateTests = new Set(Array.from(draft.tests.values()).filter(item => !item.before).map(item => item.next.id));
    const checks = [];
    for (const [id, check] of draft.checked) {
        if (privateTests.has(id) || check.status !== 'failed' || !check.component || check.asked) continue;
        check.asked = true;
        checks.push({ id, component: check.component, step: check.control === undefined ? undefined : check.control + 1 });
        if (checks.length === 4) break;
    }
    return checks;
}
