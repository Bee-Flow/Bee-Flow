/**
 * The test kind `component`: one code component of the app, drawn on its own in the headless
 * renderer (code/codeRender.mts) with the values the test gives and the fake broker of the frame
 * (agent-hub runtime/code/fakeBroker.ts) answering its calls from the test's mocks. Nothing of
 * the app's data is read and nothing reaches outside Bee Flow.
 *
 *   target  { component: '<Name>' }
 *   spec    { values: { <prop>: <literal> },          a binding prop takes its rows as a list
 *             mocks?: { queries?, events?, vars? },    the fake broker's answers by name
 *             expect: [{ path, op, value? }] }
 *   paths   text        the text the component shows (contains, notContains, is)
 *           calls       the calls it made, as "<op>:<name>" (contains, notContains, isEmpty, isNotEmpty)
 *           errors      what went wrong while drawing (isEmpty, isNotEmpty)
 *           layout      whether the frame fits its viewport without horizontal scrolling (fits)
 *
 * A run, in this order:
 *   error stale             the component is no longer declared
 *   failed                  a value no longer fits the props the component declares now (a prop
 *                           renamed, removed or retyped since the test was written): failed
 *                           before anything is drawn, one line per prop
 *   error                   code components are off, or the code has no green build
 *   infra                   the headless renderer could not draw (no browser): never a pass
 *   passed / failed         the expectations against what was drawn
 */

import { isDeepStrictEqual } from 'node:util';
import { readJourney, VIEWPORTS } from '../../testJourney.mts';
import { createRequire } from 'node:module';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { componentDecl, isComponentName } from '../../code/codeComponents.mts';
import { placementOf, testedProject } from '../../code/componentImpact.mts';
import { fitsWidth, type ComponentWidth } from '../../../shared/appCode/componentWidth.mts';
import { mockProblems, sampleColumns, valueProblems, visibleWords, type MockProblem, type ValueProblem } from '../../code/componentValues.mts';
import { readTestName, unknownKeyProblem } from '../testSpec.mts';
import { coverageOf } from '../coverage.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { CheckedSpec, Obj, RunCtx, SpecProblem, TestKind, TestReport } from '../testTypes.mts';
import type { CodeRenderOutcome } from '../../code/codeRender.mts';

const nodeRequire = createRequire(import.meta.url);

export const COMPONENT_SPEC_KEYS: readonly string[] = Object.freeze(['values', 'mocks', 'journey', 'viewport', 'expect', 'nodeId']);
const EXPECT_KEYS: readonly string[] = Object.freeze(['path', 'op', 'value']);
const MAX_EXPECT = 20;

/** Per path, the ops it takes and whether the op needs a value. */
const PATH_OPS: Readonly<Record<string, Readonly<Record<string, boolean>>>> = Object.freeze({
    text: { contains: true, notContains: true, is: true },
    calls: { contains: true, notContains: true, isEmpty: false, isNotEmpty: false },
    errors: { isEmpty: false, isNotEmpty: false },
    layout: { fits: false },
});

const componentOf = (target: Obj): string => (typeof target.component === 'string' ? target.component : '');

function readExpect(raw: unknown): Array<{ path: string; op: string; value?: unknown }> | SpecProblem {
    if (!Array.isArray(raw) || !raw.length) return { error: 'A component test needs expect with at least one { path, op, value } for text, calls, errors or layout.' };
    if (raw.length > MAX_EXPECT) return { error: `A component test has at most ${MAX_EXPECT} expectations.` };
    const out: Array<{ path: string; op: string; value?: unknown }> = [];
    for (const [i, e] of raw.entries()) {
        if (!isObject(e)) return { error: `expect[${i}] must be an object { path, op, value }.` };
        const extra = unknownKeyProblem(e, EXPECT_KEYS, `expect[${i}]`);
        if (extra) return extra;
        const path = String(e.path ?? '');
        const ops = Object.hasOwn(PATH_OPS, path) ? PATH_OPS[path] : null;
        if (!ops) return { error: `expect[${i}].path must be text, calls, errors or layout. Got ${JSON.stringify(e.path)}.` };
        const op = String(e.op ?? '');
        if (!Object.hasOwn(ops, op)) return { error: `expect[${i}]: ${path} takes the op ${Object.keys(ops).join(', ')}, not ${JSON.stringify(e.op)}.` };
        if (ops[op] && typeof e.value !== 'string') return { error: `expect[${i}]: ${path} ${op} needs a value (text).` };
        out.push({ path, op, ...(ops[op] ? { value: e.value } : {}) });
    }
    return out;
}

function validViewport(value: unknown): boolean {
    return typeof value === 'string' && VIEWPORTS.includes(value);
}

function validateLocation(def: Obj, component: string, args: Obj): SpecProblem | null {
    if (args.nodeId !== undefined && (typeof args.nodeId !== 'string' || !placementOf(def, component, args.nodeId))) {
        return { error: 'Choose the nodeId of an enabled placement of this component.' };
    }
    if (args.viewport !== undefined && !validViewport(args.viewport)) {
        return { error: `viewport is one of ${VIEWPORTS.join(', ')}.`, key: 'studio_tests.err_viewport', values: { list: VIEWPORTS.join(', ') } };
    }
    return null;
}

function check(def: Obj, target: Obj, args: Obj): CheckedSpec | SpecProblem {
    const named = readTestName(args.name);
    if ('error' in named) return named;
    const component = componentOf(target);
    const decl = componentDecl(def, component);
    if (!decl) return { error: `The app declares no code component ${JSON.stringify(component)}.`, _fixHint: 'Point the test at a component of app_code_list, or declare it with app_code_component.' };
    const extra = unknownKeyProblem(args, [...COMPONENT_SPEC_KEYS, 'name'], 'spec');
    if (extra) return extra;
    const values = args.values === undefined ? {} : args.values;
    if (!isObject(values)) return { error: 'spec.values is an object of prop -> value.' };
    const wrong = valueProblems(decl, values);
    if (wrong.length) return { error: wrong.map((p) => p.message).join(' '), _fixHint: 'Give each declared prop a value of its type; a binding prop takes its rows as a list of objects.' };
    const mocked = mockProblems(decl, args.mocks);
    if (mocked.length) return { error: mocked.map((m) => m.message).join(' ') };
    const journey = readJourney(args.journey, 'component');
    if ('error' in journey) return journey;
    const location = validateLocation(def, component, args);
    if (location) return location;
    const expect = readExpect(args.expect);
    if ('error' in expect) return expect;
    const spec: Obj = { values, ...(isObject(args.mocks) ? { mocks: args.mocks } : {}), expect };
    if (args.nodeId !== undefined) spec.nodeId = args.nodeId;
    if (journey.length) spec.journey = journey;
    if (args.viewport) spec.viewport = args.viewport;
    return { name: named.name, spec, mockPaths: [], hints: [] };
}

type Drawn = { text: string; calls: string[]; errors: string[]; layout?: ComponentWidth };

function layoutResult(size: ComponentWidth | undefined, op: string): ExpectationResult {
    const result = { path: 'layout', op, expected: size?.available, actual: size?.content, pass: !!size && op === 'fits' && fitsWidth(size) };
    if (!size || result.pass) return result;
    return {
        ...result,
        reason: `The content needs ${size.content}px but only ${size.available}px is available.`,
        reasonMsg: { key: 'studio_tests.component_too_wide', values: { available: size.available, content: size.content } },
    };
}

function passes(drawn: Drawn, e: { path: string; op: string; value?: unknown }): boolean {
    const want = typeof e.value === 'string' ? e.value : '';
    if (e.path === 'text') {
        if (e.op === 'is') return drawn.text.trim() === want.trim();
        const has = visibleWords(drawn.text).includes(visibleWords(want));
        return e.op === 'contains' ? has : !has;
    }
    const list = e.path === 'calls' ? drawn.calls : drawn.errors;
    if (e.op === 'isEmpty') return list.length === 0;
    if (e.op === 'isNotEmpty') return list.length > 0;
    const has = list.includes(want);
    return e.op === 'contains' ? has : !has;
}

/** Each expectation against what was drawn. */
export function judgeDrawn(drawn: Drawn, expect: unknown): { pass: boolean; results: ExpectationResult[] } {
    const results = (Array.isArray(expect) ? expect : []).filter(isObject).map((e) => {
        const exp = { path: String(e.path), op: String(e.op), ...(e.value !== undefined ? { value: e.value } : {}) };
        if (exp.path === 'layout') return layoutResult(drawn.layout, exp.op);
        const actual = exp.path === 'text' ? drawn.text.slice(0, 300) : exp.path === 'calls' ? drawn.calls.slice(0, 20) : drawn.errors.slice(0, 5);
        return { path: exp.path, op: exp.op, expected: exp.value, actual, pass: passes(drawn, exp) };
    });
    return { pass: results.every((r) => r.pass), results };
}

type Renderer = (input: { app: { id: string; userId: string; organizationId?: string | null }; def: Obj; component: string; nodeId?: string; values: Obj; mocks: Obj }) => Promise<CodeRenderOutcome>;
let renderFn: Renderer = (input) => (nodeRequire('../../code/codeRender.mts') as typeof import('../../code/codeRender.mts')).renderCodeComponent(input);

/** For tests: draw with `fn`; no argument restores the headless renderer. */
export function _setComponentRenderer(fn?: Renderer): void {
    renderFn = fn || ((input) => (nodeRequire('../../code/codeRender.mts') as typeof import('../../code/codeRender.mts')).renderCodeComponent(input));
}

async function switchedOff(orgId: string | null | undefined): Promise<string | null> {
    const { codeComponentsRefusal } = nodeRequire('../../codePolicy.mts') as typeof import('../../codePolicy.mts');
    return codeComponentsRefusal(orgId ?? null);
}

const mockLine = (m: MockProblem): ExpectationResult => ({
    path: m.path, op: 'fits', expected: 'a declared name', actual: null, pass: false, reason: m.message, reasonMsg: m.msg,
});

const propLine = (p: ValueProblem): ExpectationResult => ({
    path: `values.${p.prop}`, op: 'fits', expected: 'the declared prop', actual: null, pass: false, reason: p.message, reasonMsg: p.msg,
});

function missingWidth(layout: ComponentWidth | undefined, expect: unknown) {
    return !layout && Array.isArray(expect) && expect.some(e => isObject(e) && e.path === 'layout');
}

function onlyChecksRendering(spec: Obj) {
    return (Array.isArray(spec.expect) ? spec.expect : []).every(e => isObject(e) && (e.path === 'errors' || e.path === 'layout'));
}

function renderFailure(drawn: Extract<CodeRenderOutcome, { ok: false }>) {
    if (drawn.code !== 'unavailable') return { status: 'error' as const, code: drawn.code, error: drawn.reason };
    // A server without a renderer is different from a temporary browser failure on the publication screen.
    return { status: 'infra' as const, code: drawn.missing ? 'no_renderer' : 'infra', error: drawn.reason };
}

async function runTest(c: RunCtx, t: TestRow): Promise<TestReport> {
    const started = c.deps.run.now();
    const base = {
        id: t.id, kind: t.kind, target: t.target, name: t.name, wasStatus: t.lastStatus, revision: t.revision, free: true, failures: [] as ExpectationResult[],
        coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke: onlyChecksRendering(t.spec) }),
    };
    const done = (r: Partial<TestReport> & Pick<TestReport, 'status'>): TestReport => ({ ...base, ms: Math.max(0, c.deps.run.now() - started), ...r });
    const def = c.target.def as Obj;
    const decl = componentDecl(def, componentOf(t.target));
    if (!decl) return done({ status: 'error', code: 'stale', error: `The test no longer fits the app: the code component ${JSON.stringify(componentOf(t.target))} is not declared any more.` });
    // A prop, query, event or variable that changed since the test was written: red, before anything
    // is drawn. Each is a line of its own, in the person's language (reasonMsg): no English summary.
    const changed = [...valueProblems(decl, t.spec.values, c.target.model).map(propLine), ...mockProblems(decl, t.spec.mocks).map(mockLine)];
    if (changed.length) return done({ status: 'failed', failures: changed });
    const app = c.target.app as unknown as { id: string; userId: string; organizationId?: string | null };
    const off = await switchedOff(app.organizationId);
    if (off) return done({ status: 'error', code: 'switched_off', error: off });
    const journey = readJourney(t.spec.journey, 'component');
    if ('error' in journey) return done({ status: 'error', code: 'stale', error: journey.error });
    const drawn = await renderFn({
        app, def, component: componentOf(t.target), values: isObject(t.spec.values) ? t.spec.values : {},
        ...(typeof t.spec.nodeId === 'string' ? { nodeId: t.spec.nodeId } : {}),
        mocks: isObject(t.spec.mocks) ? t.spec.mocks : {}, ...(journey.length ? { journey } : {}),
        ...(typeof t.spec.viewport === 'string' ? { viewport: t.spec.viewport } : {}),
    });
    if (!drawn.ok) return done(renderFailure(drawn));
    if (drawn.interaction) {
        const { target, index } = drawn.interaction;
        return done({ status: 'failed', failures: [{
            path: `journey[${index}]`, op: 'fits', expected: target, actual: null, pass: false,
            reason: `Step ${index + 1} could not use “${target}”. Check the label and whether the control is visible, unique and enabled.`,
            reasonMsg: { key: 'studio_tests.component_step_failed', values: { n: index + 1, target } },
        }] });
    }
    if (missingWidth(drawn.layout, t.spec.expect)) {
        return done({ status: 'infra', code: 'infra', error: 'The browser could not measure the component width.' });
    }
    const verdict = judgeDrawn({ text: drawn.text, layout: drawn.layout, calls: drawn.calls.map((x) => `${x.op}:${x.name}`), errors: drawn.errors }, t.spec.expect);
    // The fast round must repeat a test when either the project or the executable changes.
    const touch = verdict.pass ? { touch: testedProject(def) } : {};
    return done({ status: verdict.pass ? 'passed' : 'failed', failures: verdict.results.filter((r) => !r.pass), ...touch });
}

/** The declared components as the form of the Tests tab shows them: name, label, and each prop with its type. */
export function componentsForForm(def: Obj, model?: unknown): Obj[] {
    const all = isObject(def.codeComponents) ? def.codeComponents : {};
    return Object.entries(all).filter(([, d]) => isObject(d)).map(([name, d]) => {
        const decl = d as Obj;
        const props = Object.entries(isObject(decl.props) ? decl.props : {}).filter(([, p]) => isObject(p)).map(([prop, p]) => {
            const spec = p as Obj;
            const columns = sampleColumns(spec, model);
            return {
                name: prop, type: String(spec.type), required: spec.required === true,
                ...(typeof spec.label === 'string' ? { label: spec.label } : {}),
                ...(Array.isArray(spec.values) ? { values: spec.values } : {}), ...(columns?.length ? { columns } : {}),
            };
        });
        const events = Object.entries(isObject(decl.events) ? decl.events : {}).filter(([, event]) => isObject(event)).map(([key, event]) => {
            const spec = event as Obj;
            return { name: key, label: typeof spec.label === 'string' && spec.label ? spec.label : key, returns: spec.returns === true };
        });
        return { name, label: typeof decl.label === 'string' && decl.label ? decl.label : name, props, ...(events.length ? { events } : {}) };
    });
}

export const componentTestKind: TestKind = {
    kind: 'component',
    specKeys: COMPONENT_SPEC_KEYS,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const component = typeof target.component === 'string' ? target.component : '';
        if (!isComponentName(component)) return { error: 'A component test needs the name of a code component of the app (target: { component }).' };
        return { target: { component }, targetKey: component };
    },
    describe(target) {
        const name = componentOf(target);
        return { text: `Code component "${name}"`, key: 'studio_tests.label_component', values: { name } };
    },
    check,
    isSmoke: onlyChecksRendering,
    expectations: (spec) => (Array.isArray(spec.expect) ? spec.expect.filter(isObject).map((e) => ({ path: String(e.path), op: String(e.op), ...(Object.hasOwn(e, 'value') ? { value: e.value } : {}) })) : []),
    changedParts(_def, _target, saved, next) {
        const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a ?? null, b ?? null);
        return [
            ...(same(saved.values, next.values) ? [] : ['values']),
            ...(same(saved.mocks, next.mocks) ? [] : ['mocks']),
            ...(same(saved.nodeId, next.nodeId) ? [] : ['nodeId']),
            ...(same(saved.journey ?? [], next.journey ?? []) ? [] : ['journey']),
            ...(same(saved.viewport ?? 'desktop', next.viewport ?? 'desktop') ? [] : ['viewport']),
        ];
    },
    // Drawn against the fake broker with the values the test gives: nothing of the app is read or
    // written, so it needs no test twin (runRound.mts needsTwin).
    outsideTwin: true,
    refusal: (orgId) => switchedOff(orgId),
    run: runTest,
};
