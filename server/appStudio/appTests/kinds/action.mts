/**
 * The test kind `action`: one action of the app, run against the latest saved draft through the
 * walker and host app_run_action uses (mcpRunAction.runOnce), in test mode: every step follows its
 * `test` answer (componentSpecs/stepMeta.js). The spec is { scope, mock, expect } (../testSpec.mts).
 * Its step paths are stored pinned to the steps' stable ids (../../stepRefs.mts) and read back to
 * the current paths before every check and run, so a test follows a step that moved.
 *
 * A run happens inside a test world (utils/testWorld.mts) and an outbound probe
 * (core/http/outboundProbe.js); its status, in this order:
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
import { actionPlaces } from '../../goLive/names.mts';
import { walkNodes } from '../../goLive/defWalk.mts';
import { nodeActionRefs } from '../../nodeActionRefs.mts';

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

type Ran = { report: RunReport; view: OutcomeView; refusals: Refusal[]; peers: string[]; crashed: boolean };

async function runOnceInWorld(c: RunCtx, t: TestRow, spec: CheckedTest['spec'], budgetMs: number): Promise<Ran> {
    const actionId = actionIdOf(t.target);
    const recorder = await startLoggedRun(c.deps.run, c.target.app, actionId, c.userId, { origin: 'test', dryRun: true });
    const t0 = c.deps.run.now();
    const settled = await probes().runWithProbeSettled(() => runInTestWorld(() => runOnce(c.target, {
        actionId, userId: c.userId, dryRun: true, test: true, scope: spec.scope, mock: spec.mock, chargeUpFront: false,
        budgetMs, tool: 'app_run_tests', recorder,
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

function budgetFor(c: RunCtx): number {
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

function judge(c: RunCtx, ran: Ran, spec: CheckedTest['spec']): Pick<TestReport, 'status' | 'failures' | 'error' | 'code' | '_fixHint'> {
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
    const { pass, results } = evaluateTest(ran.view, spec.expect, trimValue);
    return { status: pass ? 'passed' : 'failed', failures: results.filter((r) => !r.pass) };
}

async function runTest(c: RunCtx, t: TestRow): Promise<TestReport> {
    const started = c.deps.run.now();
    const smoke = onlyChecksOk(t.spec.expect);
    const base = {
        id: t.id, kind: t.kind, target: t.target, name: t.name, wasStatus: t.lastStatus, revision: t.revision,
        coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke }), free: true,
    };
    const checked = check(c.target.def, t.target, { name: t.name, ...t.spec });
    if ('error' in checked) {
        return { ...base, status: 'error', code: 'stale', ms: 0, failures: [], error: `The test no longer fits the app: ${checked.error}`, ...(checked._fixHint ? { _fixHint: checked._fixHint } : {}) };
    }
    let ran = await runOnceInWorld(c, t, checked.spec, budgetFor(c));
    let verdict = judge(c, ran, checked.spec);
    let retried = false;
    // One more run after a limit: never silently green, and labelled.
    if (verdict.status === 'infra' && (!c.limits.testsBudgetMs || c.deps.run.now() - c.startedAt < c.limits.testsBudgetMs)) {
        retried = true;
        ran = await runOnceInWorld(c, t, checked.spec, budgetFor(c));
        verdict = judge(c, ran, checked.spec);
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

/** The name a person gave an action, or null. */
function nameOf(action: Obj | null): string | null {
    return action && typeof action.name === 'string' && action.name.trim() ? action.name.trim() : null;
}

const MAX_FORM_STEPS = 50;

/**
 * What the simple form of the Tests tab needs per action: its name (null when it has none), its
 * kind and the kinds of its first steps (the editor names it by what it does), and the steps a
 * test gives an answer (path, kind, and the variable the step fills, when it has one).
 */
/** A field of a form: the name its value goes in (`form.<name>`) and the label a person sees. */
export type FormField = { name: string; label: string };

/** The fields inside a form node, each by its name once, in the order of the form. */
function fieldsOfForm(form: Obj): FormField[] {
    const out: FormField[] = [];
    const walk = (nodes: unknown): void => {
        for (const n of Array.isArray(nodes) ? nodes : []) {
            if (!isObject(n)) continue;
            const props = isObject(n.props) ? n.props : {};
            const name = typeof props.name === 'string' ? props.name.trim() : '';
            if (name && n.type !== 'form' && !out.some((f) => f.name === name)) {
                out.push({ name, label: typeof props.label === 'string' && props.label.trim() ? props.label.trim() : name });
            }
            walk(n.children);
        }
    };
    walk(form.children);
    return out;
}

/** Per action a form sends to, the fields of that form: what a test of the action can fill in. */
function formFieldsByAction(def: Obj): Map<string, FormField[]> {
    const out = new Map<string, FormField[]>();
    walkNodes(def, ({ node }) => {
        if (node.type !== 'form') return;
        for (const ref of nodeActionRefs(node)) if (!out.has(ref.actionId)) out.set(ref.actionId, fieldsOfForm(node));
    });
    return out;
}

/**
 * The actions as the test form shows them: name, kind and first steps, the steps a test answers,
 * and what runs it (the label of its button, the screen of its form, with that form's fields), so
 * an action without a name is called after what a person clicks, never after its steps alone.
 */
export function actionsForForm(def: Obj): Obj[] {
    const actions = isObject(def.actions) ? def.actions : {};
    const screens: Record<string, string> = {};
    for (const s of Array.isArray(def.screens) ? def.screens : []) if (isObject(s) && typeof s.id === 'string' && typeof s.name === 'string' && s.name.trim()) screens[s.id] = s.name.trim();
    const places = actionPlaces(def, screens);
    const fields = formFieldsByAction(def);
    return Object.keys(actions).filter((id) => isObject(actions[id])).map((id) => {
        const action = actions[id] as Obj;
        const steps = action.kind === 'sequence' && Array.isArray(action.steps) ? action.steps.filter(isObject) : [];
        const byPath = new Map<string, Obj>();
        steps.forEach((st, i) => byPath.set(`steps[${i}]`, st));
        const opts = { rootId: id, kinds: TEST_MOCK_KINDS, resolveCallee: (callee: string) => actionOf(def, callee) };
        const mockable = mockablePaths(action, opts).slice(0, MAX_FORM_STEPS).map((p) => {
            const resultVar = byPath.get(p.path)?.resultVar;
            return { path: p.path, kind: p.kind, ...(typeof resultVar === 'string' && resultVar ? { resultVar } : {}) };
        });
        return {
            id, name: nameOf(action), kind: String(action.kind ?? ''), stepCount: steps.length,
            stepKinds: steps.slice(0, 3).map((st) => String(st.kind ?? '')), mockable,
            ...(places.buttons[id] ? { button: places.buttons[id] } : {}),
            ...(places.forms[id] ? { form: places.forms[id] } : {}),
            ...(fields.has(id) ? { formFields: fields.get(id) } : {}),
        };
    });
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
