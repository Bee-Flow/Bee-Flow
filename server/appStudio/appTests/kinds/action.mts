/**
 * The test kind `action`: one action of the app, run against the latest saved draft through the
 * walker and host app_run_action uses (mcpRunAction.runOnce), in test mode: every step follows its
 * `test` answer (componentSpecs/stepMeta.js). The spec is { scope, mock, expect } (../testSpec.mts).
 * Its step paths are stored pinned to the steps' stable ids (../../stepRefs.mts) and read back to
 * the current paths before every check and run, so a test follows a step that moved.
 *
 * A run happens inside a test world (utils/testWorld.mts) and an outbound probe
 * (core/http/outboundProbe.js). With the app's test twin (goLive/twin.mts, `c.twin`) it runs THERE:
 * the steps that write rows write the twin, the run acts as the test's persona (`as`) or the
 * twin's own owner, the test's own rows (`given`) are put in first, a `{ "$ref": "<table>.<key>" }`
 * in its scope is the named row, and afterwards `rows.<table>` and `fired` read the twin; every
 * table is put back after a test that wrote. A persona whose role may not run the action gets a
 * run that stops at once (ok false). Its status, in this order:
 *   error outbound_refused    a door refused a call to the outside (provider, mail, fetch, socket)
 *   error outbound_attempted  a connection happened anyway, to a host that is not one of Bee Flow's
 *                             own (utils/socketFence.mts isOwnEndpoint); only the host is named
 *   error needs_mock          a step that reads from outside has no mocked answer
 *   error                     the test no longer fits the action (a step or the action is gone)
 *   infra                     a limit or the time budget cut the run short; it runs once more, and
 *                             a second cut stays infra, naming the variable. Never a pass.
 *   passed / failed           the expectations against the outcome
 */

import { createRequire } from 'node:module';
import { finishLoggedRun, runOnce, startLoggedRun } from '../../mcpRunAction.mts';
import type { RunReport } from '../../mcpRunAction.mts';
import type { OutcomeView } from '../../sequenceWalk.mts';
import { TEST_MOCK_KINDS, isObject, limitText, trimValue } from '../../mcpRunActionPolicy.mts';
import { SPEC_KEYS, normaliseTestSpec } from '../testSpec.mts';
import { mockablePaths } from '../mockStep.mts';
import type { CheckedTest } from '../testSpec.mts';
import { evaluateTest } from '../expectations.mts';
import { coverageOf, onlyChecksOk } from '../coverage.mts';
import { pinTestSpec, resolveTestSpec } from '../../stepRefs.mts';
import { runInTestWorld } from '../../../utils/testWorld.mts';
import type { Refusal } from '../../../utils/testWorld.mts';
import { isOwnEndpoint } from '../../../utils/socketFence.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { Obj, RunCtx, TestKind, TestReport, TestStatus } from '../testTypes.mts';
import { rowTablesOf } from '../expectations.mts';
import { resolveDeep } from '../../goLive/fixtures.mts';
import { TestDataError } from '../../goLive/twin.mts';
import type { TestScene, TwinSession } from '../../goLive/twin.mts';
import { writesRows } from '../../mcpRunHost.mts';
import { formStartValues, nameOf } from '../actionForm.mts';

const nodeRequire = createRequire(import.meta.url);
const { canonicalJson } = nodeRequire('../../../utils/stableJson') as { canonicalJson: (v: unknown) => string };

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_REPORTED_STEPS = 50;

type Probe = { peers?: ReadonlyArray<{ host?: string | null; port?: number | null }> };
type Settled<T> = { ok: boolean; result?: T; error?: unknown; probe: Probe };
const probes = (): { runWithProbeSettled: <T>(fn: () => Promise<T>) => Promise<Settled<T>> } => nodeRequire('../../../core/http/outboundProbe.js');

function actionOf(def: unknown, actionId: string): Obj | null {
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    return Object.hasOwn(actions, actionId) && isObject(actions[actionId]) ? actions[actionId] as Obj : null;
}

const actionIdOf = (target: Obj): string => (typeof target.actionId === 'string' ? target.actionId : '');

/** The spec with every step it pinned (`@<sid>`, ../../stepRefs.mts) read as that step's path now. */
function asRun(def: Obj, target: Obj, spec: Obj): Obj {
    return { ...spec, ...resolveTestSpec(spec, actionOf(def, actionIdOf(target))) };
}

/**
 * The spec checked against the action as it is now. A stored spec names its steps by stable id, so
 * it is read back to paths first: a test of step 3 still tests that step after one is inserted before it.
 */
function check(def: Obj, target: Obj, args: Obj): CheckedTest | { error: string; _fixHint?: string } {
    const actionId = actionIdOf(target);
    return normaliseTestSpec(asRun(def, target, args), actionOf(def, actionId), actionId, { resolveCallee: (id) => actionOf(def, id) });
}

const same = (a: unknown, b: unknown): boolean => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * The parts of a saved action test that `next` changes: its scope, a saved mock answer that is
 * changed or dropped, and a new mock of an await_approval step (that step already had its own
 * answer, approved). A new mock of another step only fills what ended in needs_mock before.
 */
function changedParts(def: Obj, target: Obj, saved: Obj, next: Obj): string[] {
    const out: string[] = [];
    if (!same(saved.scope, next.scope)) out.push('scope');
    const was = isObject(saved.mock) ? saved.mock : {};
    const now = isObject(next.mock) ? next.mock : {};
    for (const path of Object.keys(was)) {
        if (!Object.hasOwn(now, path)) out.push(`mock ${path} (dropped)`);
        else if (!same(was[path], now[path])) out.push(`mock ${path} (changed)`);
    }
    const added = Object.keys(now).filter((path) => !Object.hasOwn(was, path));
    if (added.length) {
        const actionId = actionIdOf(target);
        const opts = { rootId: actionId, kinds: TEST_MOCK_KINDS, resolveCallee: (id: string) => actionOf(def, id) };
        const approvals = new Set(mockablePaths(actionOf(def, actionId), opts).filter((p) => p.kind === 'await_approval').map((p) => p.path));
        for (const path of added) if (approvals.has(path)) out.push(`mock ${path} (an approval's answer)`);
    }
    return out;
}

/** The run did not get to the test's question: a rate or read limit, or the time budget. */
function blockedBy(report: RunReport, c: RunCtx): string | null {
    const hit = report.steps.find((s) => !s.mocked && (s.code === 'rate_limited' || s.code === 'read_limit'));
    if (hit) return hit.error ?? hit.code ?? 'limit';
    if (report.truncated && report.stopped) {
        const which = c.limits.testsBudgetMs ? limitText(c.limits, 'testsBudgetMs') : limitText(c.limits, 'budgetMs');
        return `the run stopped early: ${report.stopped} (${which})`;
    }
    return null;
}

function hostsOf(refusals: Refusal[]): string {
    const named = [...new Set(refusals.map((r) => (r.host ? `${r.via} ${r.host}` : r.via)))];
    return named.slice(0, 5).join(', ');
}

type Problem = { code: string; error: string; key?: string; values?: Record<string, string | number> };
export type Ran = { report: RunReport; view: OutcomeView; refusals: Refusal[]; peers: string[]; crashed: boolean; problem?: Problem };

/**
 * What a test runs: the action, the definition it runs in (the draft, or the draft with an action of
 * the kind's own, such as the write of a trigger test), who it acts as in the twin, how that one is
 * let in (the role's gate, the public surface, or no gate for the kind's own action) and the kind's
 * own reading of the outcome.
 */
export type RunPlan = {
    actionId: string; def: Obj;
    as: { persona: string } | { public: true } | null;
    gate: 'role' | 'public' | 'none';
    view?: (view: OutcomeView) => OutcomeView;
};

/** One walk of the action in a test world, against `target` (the app, or its twin) as `twin.viewer` when given. */
export async function walkInWorld(c: RunCtx, plan: RunPlan, spec: CheckedTest['spec'], budgetMs: number, on: { target: RunCtx['target']; twin?: { viewer: Obj } }): Promise<Ran> {
    const { target, twin } = on;
    const { actionId } = plan;
    // The run log is the app's own (the twin is in no list), with the person who ran the test.
    const recorder = await startLoggedRun(c.deps.run, c.target.app, actionId, c.userId, { origin: 'test', dryRun: true });
    const t0 = c.deps.run.now();
    const settled = await probes().runWithProbeSettled(() => runInTestWorld(() => runOnce(target, {
        actionId, userId: c.userId, dryRun: true, test: true, scope: spec.scope, mock: spec.mock, chargeUpFront: false,
        budgetMs, tool: 'app_run_tests', recorder, ...(twin ? { twin } : {}),
    }, c.deps.run)));
    const world = settled.result;
    // A connection to one of Bee Flow's own endpoints (its object store, the shared browser) is no egress.
    const outside = (settled.probe?.peers ?? []).filter((p) => !isOwnEndpoint(p.host, p.port));
    const peers = [...new Set(outside.map((p) => String(p.host ?? 'unknown')))];
    if (!settled.ok || !world || !world.ok) {
        await recorder.finish({ status: 'error', error: 'The run stopped unexpectedly.', errorCode: 'internal', durationMs: Math.max(0, c.deps.run.now() - t0) });
        const refusals = world ? world.refusals : [];
        if (refusals.length || peers.length) {
            const empty: RunReport = { ok: false, dryRun: true, actionId, steps: [], notes: [], free: true, mocked: 0 };
            return { report: empty, view: { ok: false, stopped: null, failed: null, vars: {}, result: null, steps: new Map() }, refusals, peers, crashed: true };
        }
        throw (world && !world.ok ? world.error : settled.error);
    }
    const { report, view } = world.value;
    await finishLoggedRun(recorder, report, view, Math.max(0, c.deps.run.now() - t0));
    if (recorder.id) report.runId = recorder.id;
    return { report, view, refusals: world.refusals, peers, crashed: false };
}

const emptyView = (stopped: string | null): OutcomeView => ({ ok: false, stopped, failed: null, vars: {}, result: null, steps: new Map() });
const emptyReport = (actionId: string): RunReport => ({ ok: false, dryRun: true, actionId, steps: [], notes: [], free: true, mocked: 0 });
const problemRan = (actionId: string, problem: Problem): Ran => ({ report: emptyReport(actionId), view: emptyView(null), refusals: [], peers: [], crashed: false, problem });

/** Whether the viewer may run the action: a role as a click is gated (runGateRules.actionRoleAccess), a visitor as a public page is. */
export function mayRun(plan: RunPlan, role: unknown): boolean {
    if (plan.gate === 'none' || role === 'owner') return true;
    if (plan.gate === 'public') {
        const surface = (nodeRequire('../../publicAccess') as { resolvePublicSurface: (d: unknown) => { ok: boolean; actionIds?: Set<string> } }).resolvePublicSurface(plan.def);
        return surface.ok && !!surface.actionIds?.has(plan.actionId);
    }
    if (typeof role !== 'string' || !role) return false;
    const gate = nodeRequire('../../runGateRules.js') as { actionRoleAccess: (d: unknown, id: string, r: string) => { allowed: boolean } };
    return gate.actionRoleAccess(plan.def, plan.actionId, role).allowed;
}

const whoOf = (as: RunPlan['as']): string => (as && 'persona' in as ? `persona "${as.persona}"` : (as ? 'a visitor of a public page' : 'this test'));

/** A `{ "$ref": "<table>.<key>" }` anywhere in the scope, read as the named row of the twin. */
async function scopeWithRows(scope: CheckedTest['spec']['scope'], scene: TestScene): Promise<CheckedTest['spec']['scope']> {
    const read = async (v: unknown, depth: number): Promise<unknown> => {
        if (depth > 6) return v;
        if (Array.isArray(v)) return Promise.all(v.map((x) => read(x, depth + 1)));
        if (!isObject(v)) return v;
        if (typeof v.$ref === 'string' && Object.keys(v).length === 1) {
            const at = v.$ref.lastIndexOf('.');
            return at > 0 ? (await scene.row(v.$ref.slice(0, at), v.$ref.slice(at + 1))) ?? null : null;
        }
        const out: Obj = {};
        for (const [k, x] of Object.entries(v)) out[k] = await read(x, depth + 1);
        return out;
    };
    return await read(scope, 0) as CheckedTest['spec']['scope'];
}

/** A step that wrote, or may have written, rows of the twin: the run counts it (its step report stops at a cap). */
export const wroteRows = (report: RunReport): boolean => report.wroteRows === true || report.steps.some((s) => writesRows(s.kind) && s.status !== 'skipped' && s.status !== 'refused');

/** The run in the app's test twin: see the header. */
async function runInTwin(c: RunCtx, session: TwinSession, plan: RunPlan, spec: CheckedTest['spec'], budgetMs: number): Promise<Ran> {
    const { actionId } = plan;
    const viewer = await session.viewerOf(plan.as);
    if (!viewer) {
        const name = plan.as && 'persona' in plan.as ? plan.as.persona : '';
        return problemRan(actionId, { code: 'persona_missing', error: `The test acts as the persona "${name}", which the test data does not have.`, key: 'studio_tests.err_persona_missing', values: { name } });
    }
    if (!mayRun(plan, viewer.role)) {
        const stopped = `The role of ${whoOf(plan.as)} may not run this action.`;
        return { report: { ...emptyReport(actionId), stopped }, view: emptyView(stopped), refusals: [], peers: [], crashed: false };
    }
    try {
        const out = await session.runTest({ given: spec.given ?? null, viewer, read: rowTablesOf(spec.expect) }, async (scene) => {
            const scope = await scopeWithRows(spec.scope, scene);
            const ran = await walkInWorld(c, plan, { ...spec, scope }, budgetMs, { target: { app: scene.app, def: plan.def, model: scene.model }, twin: { viewer: scene.viewer } });
            return { value: ran, wrote: ran.crashed || wroteRows(ran.report) };
        });
        const view = { ...out.value.view, rows: out.rows, fired: out.fired };
        return { ...out.value, view: plan.view ? plan.view(view) : view };
    } catch (err) {
        if (err instanceof TestDataError) return problemRan(actionId, { code: 'test_data', error: err.message, key: err.key, values: err.values });
        throw err;
    }
}

async function runOnceInWorld(c: RunCtx, plan: RunPlan, spec: CheckedTest['spec'], budgetMs: number): Promise<Ran> {
    if (c.twin) return runInTwin(c, c.twin, plan, spec, budgetMs);
    // Without a twin: a visitor's or a persona's run is the twin's; the draft runs as the owner, writing nothing.
    if (plan.as) return problemRan(plan.actionId, { code: 'needs_twin', error: 'A test that acts as a persona or a visitor runs in the test copy of the app, which this server does not have.', key: 'studio_tests.err_needs_twin' });
    return walkInWorld(c, plan, spec, budgetMs, { target: { ...c.target, def: plan.def } });
}

export function budgetFor(c: RunCtx): number {
    const spent = c.deps.run.now() - c.startedAt;
    const remaining = c.limits.testsBudgetMs ? Math.max(1, c.limits.testsBudgetMs - spent) : 0;
    const budget = [c.limits.budgetMs, remaining].filter((n) => n > 0).reduce((m, n) => Math.min(m, n), Number.POSITIVE_INFINITY);
    return Number.isFinite(budget) ? budget : 0;
}

function touchOf(ran: Ran): Obj {
    const captured = ran.view.captured;
    const writes = captured ? captured.wouldWrite.items.map((i) => i.tableId).filter((x): x is string => typeof x === 'string') : [];
    return {
        steps: ran.report.steps.filter((s) => s.status === 'ok').map((s) => s.path).slice(0, 100),
        writes: [...new Set(writes)],
        sent: captured ? captured.sent.count : 0,
        effects: captured ? [...new Set(captured.effects.items.map((i) => String(i.kind)))] : [],
    };
}

/** Why a run cannot be judged by its expectations (a refused call, a missing mock, a limit), or null when it can. */
export function ranProblem(c: RunCtx, ran: Ran): Pick<TestReport, 'status' | 'failures' | 'error' | 'code' | '_fixHint'> | null {
    if (ran.problem) return { status: 'error', code: ran.problem.code, failures: [], error: ran.problem.error };
    if (ran.refusals.length) {
        return { status: 'error', code: 'outbound_refused', failures: [], error: `The test tried to reach outside Bee Flow and was refused (${hostsOf(ran.refusals)}).`, _fixHint: 'Mock the step that reads from outside; a step that sends or writes is recorded, never run.' };
    }
    if (ran.peers.length) {
        return { status: 'error', code: 'outbound_attempted', failures: [], error: `A connection to ${ran.peers.slice(0, 5).join(', ')} happened during the test.` };
    }
    const unmocked = ran.report.steps.filter((s) => s.code === 'needs_mock');
    if (unmocked.length) {
        return {
            status: 'error', code: 'needs_mock', failures: [],
            error: `${unmocked.map((s) => `${s.path} (${s.kind})`).slice(0, 5).join(', ')} needs a mocked answer.`,
            _fixHint: 'Give each of these steps its answer in the test\'s mock; a test never reaches outside Bee Flow.',
        };
    }
    const blocked = blockedBy(ran.report, c);
    if (blocked) return { status: 'infra', code: 'infra', failures: [], error: blocked };
    return null;
}

/** The name a person gave the field a refused write named (its key, when no table of the app has it). */
function fieldName(model: unknown, fieldKey: string): string {
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables : [];
    for (const table of tables) {
        const fields = isObject(table) && Array.isArray(table.fields) ? table.fields : [];
        const found = fields.find((fld) => isObject(fld) && fld['key'] === fieldKey && typeof fld.name === 'string' && fld.name.trim());
        if (isObject(found)) return String(found.name).trim();
    }
    return fieldKey;
}

/** The run's view with the field a refused write named said by its name, as the editor shows it. */
function namedView(view: OutcomeView, model: unknown): OutcomeView {
    const field = view.failed?.field;
    return view.failed && field ? { ...view, failed: { ...view.failed, field: fieldName(model, field) } } : view;
}

function judge(c: RunCtx, ran: Ran, spec: CheckedTest['spec']): Pick<TestReport, 'status' | 'failures' | 'error' | 'code' | '_fixHint'> {
    const problem = ranProblem(c, ran);
    if (problem) return problem;
    // A relative date in an expectation (@today+3d) is the twin's day, as in its test data.
    const clock = c.twin?.state.clock;
    const expect = clock ? spec.expect.map((e) => (Object.hasOwn(e, 'value') ? { ...e, value: resolveDeep(e.value, clock) } : e)) : spec.expect;
    const { pass, results } = evaluateTest(namedView(ran.view, c.target.model), expect, trimValue);
    return { status: pass ? 'passed' : 'failed', failures: results.filter((r) => !r.pass) };
}

/** What a test is about before it runs: its id, kind, target, name, revision and how much it counts. */
export function reportBase(t: TestRow, smoke: boolean) {
    return {
        id: t.id, kind: t.kind, target: t.target, name: t.name, wasStatus: t.lastStatus, revision: t.revision,
        coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke }), free: true,
    };
}

/** The test as it no longer fits the app: an error with the reason, nothing run. */
export function staleReport(t: TestRow, smoke: boolean, problem: { error: string; _fixHint?: string }): TestReport {
    return { ...reportBase(t, smoke), status: 'error', code: 'stale', ms: 0, failures: [], error: `The test no longer fits the app: ${problem.error}`, ...(problem._fixHint ? { _fixHint: problem._fixHint } : {}) };
}

async function runTest(c: RunCtx, t: TestRow): Promise<TestReport> {
    const checked = check(c.target.def, t.target, { name: t.name, ...t.spec });
    if ('error' in checked) return staleReport(t, onlyChecksOk(t.spec.expect), checked);
    const as = typeof checked.spec.as === 'string' ? { persona: checked.spec.as.slice('persona:'.length) } : null;
    const actionId = actionIdOf(t.target);
    // A field the test gives no value starts as the form starts it (a date of today), on the twin's day when there is one.
    const clock = c.twin?.state.clock ?? { today: new Date().toISOString().slice(0, 10), now: new Date().toISOString() };
    const form = { ...formStartValues(c.target.def, actionId, clock), ...checked.spec.scope.form };
    const spec = { ...checked.spec, scope: { ...checked.spec.scope, form } };
    return runPlanned(c, t, spec, { actionId, def: c.target.def, as, gate: 'role' });
}

/** Run a checked spec by its plan: once, once more after a limit, and judged by its expectations. */
export async function runPlanned(c: RunCtx, t: TestRow, spec: CheckedTest['spec'], plan: RunPlan): Promise<TestReport> {
    const started = c.deps.run.now();
    const base = reportBase(t, onlyChecksOk(spec.expect));
    let ran = await runOnceInWorld(c, plan, spec, budgetFor(c));
    let verdict = judge(c, ran, spec);
    let retried = false;
    // One more run after a limit: never silently green, and labelled.
    if (verdict.status === 'infra' && (!c.limits.testsBudgetMs || c.deps.run.now() - c.startedAt < c.limits.testsBudgetMs)) {
        retried = true;
        ran = await runOnceInWorld(c, plan, spec, budgetFor(c));
        verdict = judge(c, ran, spec);
    }
    const { report, view } = ran;
    const status: TestStatus = verdict.status;
    return {
        ...base, ...verdict, free: report.free,
        ms: Math.max(0, c.deps.run.now() - started),
        ...(status !== 'passed' ? { steps: report.steps.slice(0, MAX_REPORTED_STEPS) } : {}),
        ...(report.stopped ? { stopped: report.stopped } : {}),
        ...(report.notes.length ? { notes: report.notes } : {}),
        ...(report.runId ? { runId: report.runId } : {}),
        ...(retried ? { retried: true } : {}),
        ...(view.captured ? { captured: { sent: view.captured.sent.count, effects: view.captured.effects.count, wouldWrite: view.captured.wouldWrite.count } } : {}),
        ...(status === 'passed' ? { touch: touchOf(ran) } : {}),
    };
}

export const actionTestKind: TestKind = {
    kind: 'action',
    specKeys: SPEC_KEYS,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const actionId = typeof target.actionId === 'string' ? target.actionId : (typeof args.actionId === 'string' ? args.actionId : '');
        if (!ID_RE.test(actionId)) return { error: 'An action test needs the actionId of an action of the app (target: { actionId }).' };
        return { target: { actionId }, targetKey: actionId };
    },
    describe(target, def) {
        const name = nameOf(actionOf(def, actionIdOf(target)));
        // No name: the editor names the action by what it does (the values carry no name then).
        return name
            ? { text: `Action "${name}"`, key: 'studio_tests.label_action_named', values: { name } }
            : { text: 'An action without a name', key: 'studio_tests.label_action', values: {} as Record<string, string> };
    },
    check(def, target, args) {
        const checked = check(def, target, args);
        if ('error' in checked) return checked;
        // As stored: each step path pinned to the step's stable id, where the step has one.
        const spec = pinTestSpec(checked.spec, actionOf(def, actionIdOf(target)));
        return { name: checked.name, spec, mockPaths: checked.mockPaths, hints: checked.hints };
    },
    asRun,
    isSmoke: (spec) => onlyChecksOk(spec.expect),
    expectations: (spec) => (Array.isArray(spec.expect) ? spec.expect.filter(isObject).map((e) => ({ path: String(e.path), op: String(e.op), ...(Object.hasOwn(e, 'value') ? { value: e.value } : {}) })) : []),
    changedParts,
    run: runTest,
};

export { actionsForForm } from '../actionForm.mts';
export type { FormField } from '../actionForm.mts';
