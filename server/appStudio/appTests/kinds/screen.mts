/**
 * The test kind `screen`: one screen of the app opened as a person of one role, in the app's test
 * copy (goLive/twin.mts), then clicked and filled the way a journey says, and read the way a
 * person reads it. The page is the real runtime drawn by the headless browser (services/appStudioProbe.mts,
 * agent-hub appRuntimeProbe.tsx); it does no network request, reads only the rows of the copy, and
 * an action a click starts runs on the server against the copy as that person, in test mode: a mail
 * is recorded, a call to the outside is mocked, nothing leaves Bee Flow.
 *
 *   target  { screenId }
 *   spec    { as?: "persona:<key>",            who looks (default: the first persona with a role)
 *             viewport?: desktop|tablet|mobile  one per test (default desktop)
 *             journey?: [ { click: <node> } | { fill: <node>, value } | { waitFor: { node?, text? } } ],
 *             mock?: { <actionId>: { <step path>: <answer> } },   the answers of steps that read from outside
 *             given?: { <table>: [ rows ] },   rows of this test's own, put in first
 *             reach?: boolean,                 compare the buttons the role sees with the access contract
 *             baseline?: boolean,              compare the page, as text, with the baseline a person approved
 *             expect: [ { path, op, value? } ] }
 *   paths   dom.text                the text the page shows
 *           dom.node.<id>.exists    a node (data-node-id) is on the page, .text what it shows, .count how many
 *           screen.shown            false when the role may not open the screen ("not shown to this role")
 *           rows.<table>..., sent..., effects..., wouldWrite..., fired, vars..., ok, stopped   as an action test
 *
 * A run, in this order:
 *   error stale            the screen (or a node a step names) is gone, or the spec no longer fits
 *   error needs_twin       no test copy on this server
 *   error persona_missing  the persona is not in the test data
 *   infra no_renderer      this server has no screen renderer
 *   infra                  the page never reported that it was drawn (it says what still loaded): never a pass
 *   error                  a call to the outside was refused, a step needs a mock, the page made a request
 *   passed / failed        the expectations, the reach and the baseline against what was drawn
 * A screen the role may not open is a result (`screen.shown` is false), not an error.
 */

import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { emptyCapture } from '../../mcpRunHost.mts';
import type { OutcomeView } from '../../sequenceWalk.mts';
import { rowTablesOf } from '../expectations.mts';
import type { Expectation } from '../expectations.mts';
import { sourceHashOf } from '../baselines.mts';
import { reportBase, staleReport } from './action.mts';
import { walkNodes } from '../../goLive/defWalk.mts';
import { NODE_RE, SCREEN_SPEC_KEYS, checkScreenSpec, screenIdOf, screenOf } from './screenSpec.mts';
import { journeyHost, newJourney, partLabel } from './screenJourney.mts';
import type { ScreenRun, Who } from './screenJourney.mts';
import { judgeRun } from './screenJudge.mts';
import type { Mode } from './screenSpec.mts';
import { testDataHashOfApp } from '../../goLive/twinDeps.mts';
import { screenProbe } from '../../screenRenderer.mts';
import type { ProbeDrawn, ProbeStep } from '../../../services/appStudioProbe.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { TwinSession } from '../../goLive/twin.mts';
import type { Obj, RunCtx, TestKind, TestReport } from '../testTypes.mts';

const nodeRequire = createRequire(import.meta.url);

let probeOverride: ReturnType<typeof screenProbe> | undefined;
const probeOf = (): ReturnType<typeof screenProbe> => (probeOverride === undefined ? screenProbe() : probeOverride);

/** For tests: draw with `fn` (null: no renderer); no argument puts the headless browser back. */
export function _setScreenProbe(fn?: ReturnType<typeof screenProbe>): void {
    probeOverride = fn;
}

// ── The run ────────────────────────────────────────────────────────────────

/** The persona a test looks as: the one its spec names, else the first of the test data that has a role. */
async function whoOf(session: TwinSession, spec: Obj, mode: Mode): Promise<Who | { missing: string }> {
    if (mode === 'visitor') {
        const viewer = await session.viewerOf({ public: true });
        return viewer ? { viewer, as: { public: true } } : { missing: '' };
    }
    if (typeof spec.as === 'string') {
        const key = spec.as.slice('persona:'.length);
        const viewer = await session.viewerOf({ persona: key });
        return viewer ? { viewer, as: { persona: key } } : { missing: key };
    }
    for (const persona of session.state.personas) {
        const viewer = await session.viewerOf({ persona: persona.key });
        if (viewer && typeof viewer.role === 'string' && viewer.role) return { viewer, as: { persona: persona.key } };
    }
    const viewer = await session.viewerOf(null);
    return viewer ? { viewer, as: null } : { missing: '' };
}

/** Whether the viewer's role may open the screen. */
function mayOpen(screen: Obj, role: unknown, mode: Mode): boolean {
    if (mode === 'visitor' || role === 'owner') return true;
    if (typeof role !== 'string' || !role) return false;
    return (nodeRequire('../../runGateRules.js') as { roleAllows: (s: unknown, r: string) => boolean }).roleAllows(screen, role);
}

type Surface = { ok: boolean; screenIds?: Set<string> };
type Pub = { resolvePublicSurface: (d: unknown) => Surface; buildPublicDefinition: (d: unknown, s: Surface) => Obj };

/** The definition the page is drawn from: the app's own, or for a visitor what the public page is given (null: not a public page). */
function shownDefOf(def: Obj, screenId: string, mode: Mode): Obj | null {
    if (mode !== 'visitor') return def;
    const pub = nodeRequire('../../publicAccess') as Pub;
    const surface = pub.resolvePublicSurface(def);
    return surface.ok && surface.screenIds?.has(screenId) ? pub.buildPublicDefinition(def, surface) : null;
}

const NO_TWIN = 'A screen test runs in the test copy of the app, which this server does not have.';
const NO_RENDERER = 'This server has no screen renderer, so a screen test cannot draw the screen.';

type Prepared = { r: ScreenRun; shownDef: Obj; defHash: string };

/** Everything a run needs, or the report that says why it cannot start. */
async function prepare(c: RunCtx, t: TestRow, mode: Mode): Promise<Prepared | TestReport> {
    const started = c.deps.run.now();
    const def = c.target.def as Obj;
    const smoke = screenTestKind.isSmoke(t.spec);
    const base: ScreenRun['base'] = (x) => ({ ...reportBase(t, smoke), failures: [], ms: Math.max(0, c.deps.run.now() - started), ...x });
    const checked = checkScreenSpec(def, t.target, { name: t.name, ...t.spec }, mode);
    if ('error' in checked) return staleReport(t, smoke, checked);
    if (!c.twin) return base({ status: 'error', code: 'needs_twin', error: NO_TWIN });
    const who = await whoOf(c.twin, t.spec, mode);
    if ('missing' in who) return base({ status: 'error', code: 'persona_missing', error: who.missing ? `The test looks as the persona "${who.missing}", which the test data does not have.` : 'The test data has no persona to look as.' });
    const screenId = screenIdOf(t.target);
    const shownDef = shownDefOf(def, screenId, mode);
    if (!shownDef) return staleReport(t, smoke, { error: 'This screen is not a page of the public surface of the app.' });
    const defHash = sourceHashOf(def, await testDataHashOfApp(String((c.target.app as { id: string }).id)));
    return { r: { c, t, mode, spec: t.spec, def, screenId, who, journey: newJourney(), base }, shownDef, defHash };
}

type Drawn = { drawn: ProbeDrawn; view: OutcomeView } | TestReport;

/** The page drawn in the test copy, the journey followed; the report that says why not, when it could not be. */
async function draw(p: Prepared, probe: NonNullable<ReturnType<typeof probeOf>>): Promise<Drawn> {
    const { r, shownDef } = p;
    const { c, spec, journey } = r;
    const expect = (Array.isArray(spec.expect) ? spec.expect : []) as Expectation[];
    const out = await (c.twin as TwinSession).runTest({ given: (spec.given as Record<string, unknown> | undefined) ?? null, viewer: r.who.viewer, read: rowTablesOf(expect) }, async (scene) => {
        const outcome = await probe({
            app: { id: scene.app.id, userId: scene.app.userId }, def: shownDef, model: scene.model, screenId: r.screenId,
            viewer: { id: String(r.who.viewer.id), role: String(r.who.viewer.role ?? 'owner'), name: 'person' },
            ...(typeof spec.viewport === 'string' ? { viewport: spec.viewport } : {}),
            journey: Array.isArray(spec.journey) ? spec.journey as ProbeStep[] : [], onAction: journeyHost(r, scene),
            onStep: (i, step) => { const node = 'click' in step ? step.click : 'fill' in step ? step.fill : ''; journey.at = { n: i + 1, node, label: partLabel(r.def, r.screenId, node) }; },
        });
        return { value: outcome, wrote: journey.wrote };
    });
    const outcome = out.value;
    if (!outcome.ok) {
        return outcome.code === 'no_renderer'
            ? r.base({ status: 'infra', code: 'no_renderer', error: `This server has no screen renderer (${outcome.reason}), so a screen test cannot draw the screen.` })
            : r.base({ status: 'infra', code: 'infra', error: `Nothing was drawn: ${outcome.reason}.`, ...(journey.notes.length ? { notes: journey.notes } : {}) });
    }
    const view: OutcomeView = { ok: journey.ok, stopped: journey.stopped, failed: journey.failed, vars: journey.vars, result: null, steps: new Map(), captured: journey.captured, rows: out.rows, fired: out.fired };
    return { drawn: outcome, view };
}

export async function runScreenTest(c: RunCtx, t: TestRow, mode: Mode): Promise<TestReport> {
    const p = await prepare(c, t, mode);
    if ('status' in p) return p;
    const { r, defHash } = p;
    if (!mayOpen(screenOf(r.def, r.screenId) as Obj, r.who.viewer.role, mode)) {
        // A screen the role may not open is a result of the test: nothing is drawn.
        const view: OutcomeView = { ok: true, stopped: null, failed: null, vars: {}, result: null, steps: new Map(), captured: emptyCapture() };
        return judgeRun(r, { drawn: null, shown: false, view, defHash });
    }
    const probe = probeOf();
    if (!probe) return r.base({ status: 'infra', code: 'no_renderer', error: NO_RENDERER });
    const drawn = await draw(p, probe);
    return 'status' in drawn ? drawn : judgeRun(r, { drawn: drawn.drawn, shown: true, view: drawn.view, defHash });
}

/** The screens as the Tests view's form lists them: id, name and the nodes a journey can name. */
export function screensForForm(def: Obj): Obj[] {
    return (Array.isArray(def.screens) ? def.screens : []).filter(isObject).map((s) => {
        const id = String(s.id ?? '');
        const nodes: Obj[] = [];
        walkNodes(def, ({ screenId, node }) => {
            if (screenId !== id || typeof node.id !== 'string') return;
            const props = isObject(node.props) ? node.props : {};
            nodes.push({ id: node.id, type: String(node.type ?? ''), label: typeof props.label === 'string' ? props.label : (typeof props.text === 'string' ? props.text : '') });
        });
        return { id, name: typeof s.name === 'string' && s.name ? s.name : id, nodes: nodes.slice(0, 200) };
    });
}

/** The personas of the app's test data, as the screen test's form offers them (who the page is looked at as). */
export async function personasForForm(appId: string): Promise<Obj[]> {
    try {
        const { fixtureStore } = nodeRequire('../../goLive/twinDeps.mts') as typeof import('../../goLive/twinDeps.mts');
        const parts = await fixtureStore().listFixtures(appId);
        return parts.filter((p) => p.part === 'personas' && p.setKey === 'default').flatMap((p) => p.data.filter(isObject)).slice(0, 50)
            .map((p) => ({ key: String(p.key ?? ''), label: typeof p.label === 'string' && p.label ? p.label : String(p.key ?? ''), role: typeof p.role === 'string' ? p.role : null }));
    } catch {
        return [];
    }
}

export const screenTestKind: TestKind = {
    kind: 'screen',
    specKeys: SCREEN_SPEC_KEYS,
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        const screenId = typeof target.screenId === 'string' ? target.screenId : (typeof args.screenId === 'string' ? args.screenId : '');
        if (!NODE_RE.test(screenId)) return { error: 'A screen test needs the id of a screen of the app (target: { screenId }).' };
        return { target: { screenId }, targetKey: screenId };
    },
    describe(target, def) {
        const screen = screenOf(def, screenIdOf(target));
        const name = screen && typeof screen.name === 'string' && screen.name.trim() ? screen.name.trim() : '';
        return name
            ? { text: `Screen "${name}"`, key: 'studio_tests.label_screen_named', values: { name } }
            : { text: 'A screen without a name', key: 'studio_tests.label_screen', values: {} as Record<string, string> };
    },
    check: (def, target, args) => checkScreenSpec(def, target, args, 'persona'),
    isSmoke: (spec) => (Array.isArray(spec.expect) ? spec.expect : []).every((e) => isObject(e) && e.path === 'ok') && spec.baseline !== true,
    expectations: (spec) => (Array.isArray(spec.expect) ? spec.expect.filter(isObject).map((e) => ({ path: String(e.path), op: String(e.op), ...(Object.hasOwn(e, 'value') ? { value: e.value } : {}) })) : []),
    changedParts(_def, _target, saved, next) {
        const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a ?? null, b ?? null);
        return ['as', 'viewport', 'journey', 'given', 'mock', 'reach', 'baseline'].filter((k) => !same(saved[k], next[k]));
    },
    run: (c, t) => runScreenTest(c, t, 'persona'),
};
