/**
 * What a screen test says of a run once the page was drawn (or not shown at all): the expectations
 * on the page and on the rows the clicks left, the buttons against the access contract, and the look
 * against the baseline a person approved. ./screen.mts runs the test; ./screenJourney.mts holds what
 * the clicks did.
 */

import { createRequire } from 'node:module';
import { isObject, trimValue } from '../../mcpRunActionPolicy.mts';
import type { OutcomeView } from '../../sequenceWalk.mts';
import { evaluateTest, judgeValue } from '../expectations.mts';
import type { Expectation, ExpectationResult } from '../expectations.mts';
import { baselineStore, compareDrawing, overCap } from '../baselines.mts';
import { buttonsOf, screenReach } from '../../goLive/screenReachCheck.mts';
import type { ProbeDrawn } from '../../../services/appStudioProbe.mts';
import { DOM_PATH_RE, screenIdOf } from './screenSpec.mts';
import { actionName, lineOf } from './screenJourney.mts';
import type { ScreenRun } from './screenJourney.mts';
import type { Obj, TestReport } from '../testTypes.mts';

const nodeRequire = createRequire(import.meta.url);

export type Drawing = { drawn: ProbeDrawn | null; shown: boolean; view: OutcomeView; defHash: string };

function domValue(drawn: ProbeDrawn | null, path: string): unknown {
    if (!drawn) return undefined;
    if (path === 'dom.text') return drawn.text;
    const m = DOM_PATH_RE.exec(path);
    if (!m) return undefined;
    const found = drawn.nodes.filter((n) => n.id === m[1]);
    return m[2] === 'exists' ? found.length > 0 : m[2] === 'count' ? found.length : (found[0]?.text ?? null);
}

const isDom = (e: Expectation): boolean => e.path.startsWith('dom.') || e.path === 'screen.shown';

/** The expectations on the page and on whether the role sees the screen at all. */
function pageResults(r: ScreenRun, d: Drawing, expect: Expectation[]): ExpectationResult[] {
    return expect.filter(isDom).map((e) => {
        if (e.path === 'screen.shown') return judgeValue(d.shown, e, trimValue);
        if (!d.shown) {
            return { path: e.path, op: e.op, expected: e.value, actual: null, pass: false, reason: 'This screen is not shown to this role.', reasonMsg: { key: 'studio_tests.screen_not_shown', values: { role: String(r.who.viewer.role ?? '') } } };
        }
        return judgeValue(domValue(d.drawn, e.path), e, trimValue);
    });
}

/** The expectations on the rows, the mails and the variables the clicks left, as an action test reads them. */
function runResults(d: Drawing, expect: Expectation[]): ExpectationResult[] {
    const mine = expect.filter((e) => !isDom(e));
    return evaluateTest(d.view, mine, trimValue).results;
}

/** Whether the test itself expects the run to stop (a check on ok or stopped): then a stopped action is no failure of its own. */
const expectsStop = (expect: Expectation[]): boolean => expect.some((e) => e.path === 'ok' || e.path === 'stopped' || e.path.startsWith('stopped.'));

/** The buttons the role sees against the access contract of the live version and of the draft. */
function reachLines(r: ScreenRun, drawn: ProbeDrawn, role: string): ExpectationResult[] {
    const { buildAccessContract } = nodeRequire('../../goLive/accessContract.mts') as typeof import('../../goLive/accessContract.mts');
    const model = r.c.twin?.state.model ?? {};
    const live = (r.c.target.app as { publishedDefinition?: unknown }).publishedDefinition;
    const now = buildAccessContract(r.def, model);
    const before = isObject(live) ? buildAccessContract(live, model) : now;
    // The buttons of the screen in the live version and in the draft: one that is gone from the draft is a button lost.
    const seen = new Set<string>();
    const buttons = [...(isObject(live) ? buttonsOf(live, r.screenId) : []), ...buttonsOf(r.def, r.screenId)].filter((b) => !seen.has(`${b.nodeId}/${b.actionId}`) && !!seen.add(`${b.nodeId}/${b.actionId}`));
    const lines = screenReach({
        buttons, shownNodeIds: new Set(drawn.firstNodes.map((n) => n.id)), role,
        allowedBefore: new Set(before.roles[role]?.actions ?? []), allowedNow: new Set(now.roles[role]?.actions ?? []),
    });
    return lines.map((l) => {
        const button = l.label || actionName(r.def, l.actionId) || l.nodeId;
        const action = actionName(r.def, l.actionId) ?? button;
        const lost = l.kind === 'lost';
        return lineOf(
            { path: `reach.${l.nodeId}.${l.actionId}`, op: 'eq' },
            lost ? `The role "${role}" may run "${action}", but the button "${button}" is not shown to it.` : `The button "${button}" is shown to the role "${role}", which may not run "${action}".`,
            lost ? 'studio_tests.reach_button_lost' : 'studio_tests.reach_button_dead', { role, button, action },
        );
    });
}

type Look = { failure?: ExpectationResult; note?: string; error?: { code: string; error: string } };

const PLATFORM_NOTE = 'The look of this screen differs from its baseline only because the renderer or the house style of Bee Flow changed; your app did not. This never fails a test: approve the new look when you have seen it.';

/** The test's baseline against what was drawn: a line to fail on, a note that never blocks, or an error to say. */
async function lookVerdict(r: ScreenRun, drawn: ProbeDrawn, defHash: string): Promise<Look> {
    const cap = overCap(drawn.snapshot);
    if (cap) return { error: { code: 'snapshot_too_large', error: `The screen is larger than the ${cap} bytes a baseline keeps (STUDIO_APP_TEST_SNAPSHOT_BYTES).` } };
    const store = baselineStore();
    const appId = String((r.c.target.app as { id: string }).id);
    const row = await store.getBaseline(appId, r.t.id);
    const now = { snapshot: drawn.snapshot, stamp: drawn.stamp, defHash };
    // What this run drew waits as a proposal, for a person to approve: no baseline yet, or another look.
    const approved = row?.approved ?? null;
    const verdict = approved ? compareDrawing(approved, now) : 'changed';
    if (verdict !== 'same' && row?.proposed?.snapshot !== now.snapshot) await store.propose(appId, r.t.id, now, null);
    if (!approved) {
        return { error: { code: 'no_baseline', error: row?.proposed ? 'The baseline of this screen waits for a person to approve it in the Tests view.' : 'This test compares with a baseline, and none is approved yet: propose one, and a person approves it in the Tests view.' } };
    }
    if (verdict === 'same') return {};
    if (verdict === 'platform') return { note: PLATFORM_NOTE };
    return { failure: lineOf({ path: 'snapshot', op: 'matchesBaseline' }, 'The screen no longer looks like its approved baseline.', 'studio_tests.screen_baseline_changed') };
}

/** The touch set kept on a passed test: the screen, the actions its clicks ran and the tables they wrote. */
function touchOf(r: ScreenRun): Obj {
    const j = r.journey;
    const writes = j.captured.wouldWrite.items.map((i) => i.tableId).filter((x): x is string => typeof x === 'string');
    return { screens: [screenIdOf(r.t.target)], steps: [], actions: [...j.clicked], writes: [...new Set(writes)], sent: j.captured.sent.count, effects: [] };
}

/** Whether the buttons are compared with the contract: asked for, and a role that is not the owner's. */
function wantsReach(r: ScreenRun): string | null {
    const role = r.who.viewer.role;
    return r.spec.reach === true && r.mode === 'persona' && typeof role === 'string' && role !== 'owner' ? role : null;
}

/** The run cannot be judged by its expectations: the page asked the network, or an action met a refusal or a missing mock. */
function blocked(r: ScreenRun, d: Drawing): TestReport | null {
    const { journey: j } = r;
    if (d.drawn && d.drawn.net.length) {
        return r.base({ status: 'error', code: 'page_request', error: `The page tried to make a network request (${d.drawn.net.slice(0, 3).join(', ')}); a screen test page makes none.`, notes: j.notes });
    }
    return j.problem ? r.base({ ...j.problem, notes: j.notes }) : null;
}

function needsVisiblePage(spec: Obj, expect: Expectation[]): boolean {
    return !!spec.baseline || !!spec.reach || (Array.isArray(spec.journey) && spec.journey.length > 0) || expect.some(e => !isDom(e));
}

/** The results of everything but the look: the page, the rows, the stops, the steps and the reach. */
function resultsOf(r: ScreenRun, d: Drawing): ExpectationResult[] {
    const expect = (Array.isArray(r.spec.expect) ? r.spec.expect : []) as Expectation[];
    const results = pageResults(r, d, expect);
    if (!d.shown) {
        // A visibility check can deliberately expect denial. A click, baseline, row or reach
        // check never ran in this case, even when its expected count would have been zero.
        if (needsVisiblePage(r.spec, expect) && results.every(x => x.pass)) {
            results.push(lineOf({ path: 'screen.shown', op: 'is' }, 'This screen is not shown to this role.', 'studio_tests.screen_not_shown', { role: String(r.who.viewer.role ?? '') }));
        }
        return results;
    }
    const stopped = !expectsStop(expect) && r.journey.stops.length > 0;
    // Keep the journey's more specific stop reason instead of reporting the implicit stop twice.
    results.push(...runResults(d, expect).filter(x => !stopped || x.path !== 'ok'));
    if (stopped) results.push(...r.journey.stops);
    const sf = d.drawn?.stepFailure;
    if (sf) results.push({ path: `journey[${sf.index}]`, op: 'runs', actual: 'stopped', pass: false, reason: sf.reason, reasonMsg: { key: sf.key, values: sf.values } });
    const role = wantsReach(r);
    if (d.drawn && role) results.push(...reachLines(r, d.drawn, role));
    return results;
}

/** The report of a run that was drawn (or not shown): every expectation, the reach and the look. */
export async function judgeRun(r: ScreenRun, d: Drawing): Promise<TestReport> {
    const stopped = blocked(r, d);
    if (stopped) return stopped;
    const results = resultsOf(r, d);
    const notes = [...r.journey.notes];
    // Never propose a partial drawing after a failed interaction.
    if (d.drawn && r.spec.baseline === true && !d.drawn.stepFailure && !r.journey.stops.length) {
        const look = await lookVerdict(r, d.drawn, d.defHash);
        if (look.error) return r.base({ status: 'error', code: look.error.code, error: look.error.error, notes });
        if (look.failure) results.push(look.failure);
        if (look.note) notes.push(look.note);
    }
    const failed = results.filter((x) => !x.pass);
    return r.base({ status: failed.length ? 'failed' : 'passed', failures: failed, ...(notes.length ? { notes } : {}), ...(failed.length ? {} : { touch: touchOf(r) }) });
}
