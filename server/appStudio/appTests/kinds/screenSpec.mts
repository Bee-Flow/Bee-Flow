/**
 * The spec of a screen test, read and checked against the app as it is now (the kind itself is
 * ./screen.mts): the journey of steps, the expectations on the page, the mocked answers, the window
 * size and the two comparisons. A word that is not part of a test is refused by name.
 */

import { isObject } from '../../mcpRunActionPolicy.mts';
import { walkNodes } from '../../goLive/defWalk.mts';
import { readGiven, readTestName, unknownKeyProblem } from '../testSpec.mts';
import { expectationOps, isUnaryOp, pathProblem } from '../expectations.mts';
import type { Expectation } from '../expectations.mts';
import { NODE_RE, readJourney, VIEWPORTS } from '../../testJourney.mts';
import type { ProbeStep } from '../../../services/appStudioProbe.mts';
import type { CheckedSpec, Obj, SpecProblem } from '../testTypes.mts';

export const SCREEN_SPEC_KEYS: readonly string[] = Object.freeze(['as', 'viewport', 'journey', 'mock', 'expect', 'given', 'reach', 'baseline']);
/** A public page is looked at by a visitor: no persona, no role to compare. */
export const PAGE_SPEC_KEYS: readonly string[] = Object.freeze(['viewport', 'journey', 'mock', 'expect', 'given', 'baseline']);

const MAX_EXPECT = 50;
export { NODE_RE };
const AS_RE = /^persona:[A-Za-z0-9_-]{1,40}$/;
export const DOM_PATH_RE = /^dom\.node\.([A-Za-z0-9_-]{1,80})\.(exists|text|count)$/;

export type Mode = 'persona' | 'visitor';

export const screenIdOf = (target: Obj): string => (typeof target.screenId === 'string' ? target.screenId : '');
export const screenOf = (def: Obj, id: string): Obj | null => {
    const screens = Array.isArray(def.screens) ? def.screens : [];
    return (screens.find((s) => isObject(s) && s.id === id) as Obj | undefined) ?? null;
};

/** The ids of the nodes a screen holds. */
function nodesOf(def: Obj, screenId: string): Map<string, Obj> {
    const out = new Map<string, Obj>();
    walkNodes(def, ({ screenId: at, node }) => { if (at === screenId && typeof node.id === 'string') out.set(node.id, node); });
    return out;
}

const bad = (error: string, key: string, values: Record<string, string | number> = {}): SpecProblem => ({ error, key, values });

const READS_HINT = 'Read dom.text, dom.node.<id>.exists|text|count, screen.shown, rows.<table>, sent, effects, fired or vars.';

function readOneExpect(e: unknown, i: number, ops: string[]): Expectation | SpecProblem {
    const where = `expect[${i}]`;
    if (!isObject(e)) return { error: `${where} must be an object { path, op, value }.` };
    const extra = unknownKeyProblem(e, ['path', 'op', 'value'], where);
    if (extra) return extra;
    const path = typeof e.path === 'string' ? e.path.trim() : '';
    const op = typeof e.op === 'string' ? e.op : '';
    const problem = path === 'screen.shown' || path === 'dom.text' || DOM_PATH_RE.test(path) ? null : pathProblem(path, []);
    if (problem) return { error: `${where}: ${problem}.`, _fixHint: READS_HINT };
    if (!ops.includes(op)) return { error: `${where}.op "${op.slice(0, 40)}" is not an op.`, _fixHint: `Ops: ${ops.join(', ')}.` };
    if (!isUnaryOp(op) && !Object.hasOwn(e, 'value')) return { error: `${where}: op ${op} needs a value.` };
    return { path, op, ...(isUnaryOp(op) ? {} : { value: e.value }) };
}

function readExpect(raw: unknown, needed: boolean): Expectation[] | SpecProblem {
    if (raw === undefined || raw === null) return needed ? bad('A screen test needs expect (or a baseline to compare with).', 'studio_tests.err_screen_expect') : [];
    if (!Array.isArray(raw) || raw.length > MAX_EXPECT || (needed && !raw.length)) return bad(`expect is a list of at most ${MAX_EXPECT} { path, op, value } (and at least one without a baseline).`, 'studio_tests.err_screen_expect');
    const ops = expectationOps();
    const out: Expectation[] = [];
    for (const [i, e] of raw.entries()) {
        const one = readOneExpect(e, i, ops);
        if ('error' in one) return one;
        out.push(one);
    }
    return out;
}

function readMock(raw: unknown): { mock: Obj } | SpecProblem {
    if (raw === undefined || raw === null) return { mock: {} };
    if (!isObject(raw) || Object.values(raw).some((v) => !isObject(v)) || JSON.stringify(raw).length > 200_000) return bad('mock is { <actionId>: { <step path>: <answer> } }.', 'studio_tests.err_screen_mock');
    return { mock: raw };
}

const asProblem = (as: unknown): boolean => as !== undefined && as !== null && as !== '' && !(typeof as === 'string' && AS_RE.test(as));

/** The persona, the window size and the two flags of a spec, or what is wrong with them. */
function readSettings(args: Obj, mode: Mode): { settings: Obj } | SpecProblem {
    if (mode === 'persona' && asProblem(args.as)) return bad('as names a persona of the test data: "persona:<name>".', 'studio_tests.err_as');
    if (args.viewport !== undefined && !(typeof args.viewport === 'string' && VIEWPORTS.includes(args.viewport))) return bad(`viewport is one of ${VIEWPORTS.join(', ')}.`, 'studio_tests.err_viewport', { list: VIEWPORTS.join(', ') });
    for (const flag of ['reach', 'baseline']) if (args[flag] !== undefined && typeof args[flag] !== 'boolean') return bad(`${flag} is true or false.`, 'studio_tests.err_screen_flag', { flag });
    const settings: Obj = {};
    if (typeof args.as === 'string' && args.as) settings.as = args.as;
    if (typeof args.viewport === 'string') settings.viewport = args.viewport;
    if (args.reach === true) settings.reach = true;
    if (args.baseline === true) settings.baseline = true;
    return { settings };
}

function fileControl(node: Obj | undefined, picker: boolean): boolean {
    const props = isObject(node?.props) ? node.props : {};
    if (picker) return node?.type === 'file_dropzone' && (props.process ?? 'collect') === 'collect';
    return node?.type === 'file_batch_queue' && props.allowDownload !== false && props.downloadMode === 'originals';
}

/** The first step that names a part the screen does not have, as the problem to say. */
function missingNode(journey: ProbeStep[], ids: Map<string, Obj>): SpecProblem | null {
    for (const [i, s] of journey.entries()) {
        if ('pickFiles' in s || 'download' in s) {
            const node = 'pickFiles' in s ? s.pickFiles : s.download;
            if (!fileControl(ids.get(node), 'pickFiles' in s)) {
                return bad('Choose a local file picker in collect mode or a file queue with originals enabled.', 'studio_files.fixture_target', {});
            }
            continue;
        }
        const node = 'click' in s ? s.click : ('fill' in s ? s.fill : null);
        if (node && !ids.has(node)) return bad(`journey[${i}] names the node "${node}", which is not on the screen.`, 'studio_tests.err_screen_node', { n: i + 1, node });
    }
    return null;
}

/** The spec checked against the app as it is now (a screen or node that is gone is a problem with a hint). */
export function checkScreenSpec(def: Obj, target: Obj, args: Obj, mode: Mode): CheckedSpec | SpecProblem {
    const named = readTestName(args.name);
    if ('error' in named) return named;
    const screenId = screenIdOf(target);
    if (!screenOf(def, screenId)) return bad(`The app has no screen ${JSON.stringify(screenId)}.`, 'studio_tests.err_screen_gone', { screen: screenId });
    const extra = unknownKeyProblem(args, [...(mode === 'visitor' ? PAGE_SPEC_KEYS : SCREEN_SPEC_KEYS), 'name'], 'spec');
    if (extra) return extra;
    const settings = readSettings(args, mode);
    if ('error' in settings) return settings;
    const journey = readJourney(args.journey);
    if ('error' in journey) return journey;
    const gone = missingNode(journey, nodesOf(def, screenId));
    if (gone) return gone;
    const expect = readExpect(args.expect, args.baseline !== true);
    if (!Array.isArray(expect)) return expect;
    const read = readMock(args.mock);
    if ('error' in read) return read;
    const given = readGiven(args.given);
    if ('error' in given) return given;
    return { name: named.name, spec: { ...settings.settings, journey, mock: read.mock, expect, ...given }, mockPaths: [], hints: [] };
}
