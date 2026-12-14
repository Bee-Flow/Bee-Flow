/**
 * The journey of a screen test on the server side (./screen.mts runs the test, ./screenJudge.mts
 * judges it): what the clicks of the page did to the test copy. A click starts an action; the page
 * hands it to `journeyHost`, which runs it as the person in the copy (test mode: mails recorded, the
 * outside mocked) and folds what it did into the `Journey`: variables, what was recorded, whether
 * rows were written, one line per action that stopped, naming the step, the part and the step of the
 * action.
 */

import { isObject } from '../../mcpRunActionPolicy.mts';
import type { Capture } from '../../mcpRunHost.mts';
import { emptyCapture } from '../../mcpRunHost.mts';
import type { OutcomeView } from '../../sequenceWalk.mts';
import { walkNodes } from '../../goLive/defWalk.mts';
import type { TestScene, TwinSession } from '../../goLive/twin.mts';
import type { ExpectationResult } from '../expectations.mts';
import { budgetFor, mayRun, ranProblem, walkInWorld, wroteRows } from './action.mts';
import type { Ran } from './action.mts';
import type { Mode } from './screenSpec.mts';
import type { ProbeRequest, ProbeReply } from '../../../services/appStudioProbe.mts';
import type { Obj, RunCtx, TestReport } from '../testTypes.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';

export type Who = { viewer: Awaited<ReturnType<TwinSession['viewerOf']>> & object; as: { persona: string } | { public: true } | null };

/** What the journey did to the app: the actions its clicks ran, merged, in the shape an action test reads. */
export type Journey = {
    ok: boolean; failed: OutcomeView['failed']; stopped: string | null; vars: Obj; captured: Capture; wrote: boolean; notes: string[];
    problem: ReturnType<typeof ranProblem>; clicked: Set<string>;
    /** The step of the journey being taken (1-based) and the part of the screen it acts on. */
    at: { n: number; node: string; label: string };
    /** Each action that stopped, as a line naming the step, the button and the step of the action. */
    stops: ExpectationResult[];
};

export const newJourney = (): Journey => ({
    ok: true, failed: null, stopped: null, vars: {}, captured: emptyCapture(), wrote: false, notes: [], problem: null, clicked: new Set(),
    at: { n: 0, node: '', label: '' }, stops: [],
});

/** Everything one run of a screen test knows. */
export type ScreenRun = {
    c: RunCtx; t: TestRow; mode: Mode; spec: Obj; def: Obj; screenId: string; who: Who; journey: Journey;
    base: (r: Partial<TestReport> & Pick<TestReport, 'status'>) => TestReport;
};

/** A failed line of a result: where (a path and an op), what is wrong in words, and the same as a key with values. */
export const lineOf = (at: { path: string; op: string }, reason: string, key: string, values: Record<string, string | number> = {}): ExpectationResult => ({
    path: at.path, op: at.op, actual: 'differs', pass: false, reason, reasonMsg: { key, values },
});

/** What a person calls a part of a screen: its label or its words, else the kind of part. */
export function partLabel(def: Obj, screenId: string, nodeId: string): string {
    let out = '';
    walkNodes(def, ({ screenId: at, node }) => {
        if (at !== screenId || node.id !== nodeId) return;
        const props = isObject(node.props) ? node.props : {};
        out = [props.label, props.text, props.title].find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? String(node.type ?? nodeId);
    });
    return out || nodeId;
}

/** The name a person gave an action of the definition, or null. */
export function actionName(def: Obj, actionId: string): string | null {
    const action = isObject(def.actions) && isObject(def.actions[actionId]) ? def.actions[actionId] as Obj : null;
    return action && typeof action.name === 'string' && action.name.trim() ? action.name.trim() : null;
}

/** Where an action stopped: the number of its step ("2", or "2, 1" for a step inside one) and what it said. */
function stoppedAt(failed: { path: string; error?: unknown } | null, stopped: string | null): { step: string; error: string } {
    if (!failed) return { step: '', error: stopped ?? 'an error' };
    const steps = [...failed.path.matchAll(/steps\[(\d+)\]/g)].map((m) => String(Number(m[1]) + 1));
    return { step: steps.join(', '), error: String(failed.error ?? '') };
}

const sayAt = (at: { step: string; error: string }): string => (at.step ? `step ${at.step}: ${at.error}` : at.error);

function mergeCaptured(into: Capture, from: Capture | undefined): void {
    if (!from) return;
    for (const k of ['sent', 'effects', 'wouldWrite'] as const) {
        into[k].count += from[k].count;
        into[k].items.push(...from[k].items);
    }
}

const whereOf = (j: Journey): string => `Step ${j.at.n} (${j.at.label})`;

/** The action a click started stopped: the journey says so, once, in words. */
function noteStop(r: ScreenRun, label: string, ran: Ran): string {
    const j = r.journey;
    const where = stoppedAt(ran.view.failed, ran.view.stopped);
    const at = sayAt(where);
    j.ok = false;
    j.failed ??= ran.view.failed;
    j.stopped ??= ran.view.stopped;
    j.notes.push(`${whereOf(j)}: the action "${label}" stopped at ${at}`);
    j.stops.push(lineOf(
        { path: `journey[${j.at.n - 1}]`, op: 'runs' }, `Step ${j.at.n}, on “${j.at.label}”, ran the action “${label}”, which stopped at ${at}.`,
        where.step ? 'studio_tests.screen_action_stopped_at' : 'studio_tests.screen_action_stopped_plain', { n: j.at.n, node: j.at.label, action: label, step: where.step, error: where.error },
    ));
    return at;
}

type One = { scene: TestScene; req: ProbeRequest; actionId: string; vars: Obj };

/** One action of a click, run in the copy as the person. */
async function runOne(r: ScreenRun, o: One): Promise<ProbeReply> {
    const { c, who, journey: j } = r;
    const { actionId, vars, req, scene } = o;
    const plan = { actionId, def: r.def, as: who.as, gate: r.mode === 'visitor' ? 'public' as const : 'role' as const };
    j.clicked.add(actionId);
    if (!mayRun(plan, who.viewer.role)) {
        const stopped = `The role of this person may not run the action "${actionId}".`;
        j.ok = false;
        j.stopped ??= stopped;
        j.notes.push(`${whereOf(j)}: ${stopped}`);
        return { ok: false, vars, error: stopped };
    }
    const forms = Object.values(req.forms);
    const mock = isObject(r.spec.mock) && isObject(r.spec.mock[actionId]) ? r.spec.mock[actionId] as Obj : {};
    const spec = { scope: { form: req.formValues ?? (forms.length === 1 ? forms[0] : {}), vars, item: req.item, params: {} }, mock, expect: [] };
    const ran: Ran = await walkInWorld(c, plan, spec as never, budgetFor(c), { target: { app: scene.app, def: r.def, model: scene.model }, twin: { viewer: scene.viewer } });
    mergeCaptured(j.captured, ran.view.captured);
    if (ran.crashed || wroteRows(ran.report)) j.wrote = true;
    j.problem ??= ranProblem(c, ran);
    const next = { ...vars, ...ran.view.vars };
    j.vars = next;
    const label = actionName(r.def, actionId) ?? (j.at.label || 'an action');
    if (!ran.view.ok) return { ok: false, vars: next, error: noteStop(r, label, ran) };
    j.notes.push(`${whereOf(j)}: the action "${label}" ran to its end.`);
    return { ok: true, vars: next };
}

/** The function the page calls for a click: its actions, in order, stopping at the first that does not end well. */
export function journeyHost(r: ScreenRun, scene: TestScene): (req: ProbeRequest) => Promise<ProbeReply> {
    return async (req) => {
        const ids = Array.isArray(req.slot) ? req.slot.map(String) : [String(req.slot)];
        let reply: ProbeReply = { ok: true, vars: req.vars };
        for (const actionId of ids) {
            reply = await runOne(r, { scene, req, actionId, vars: reply.vars });
            if (!reply.ok) return reply;
        }
        return reply;
    };
}
