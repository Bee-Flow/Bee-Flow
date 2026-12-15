/**
 * The same click, fill and wait steps run in two test environments. A screen step names a native
 * node by id. A component step names a control inside the isolated frame by its accessible label.
 * No selectors, script, arbitrary keys or navigation commands are part of either format.
 */
import { validArchive, validFixture } from '../shared/appDefinition/localFiles.mjs';
import type { ProbeStep } from '../services/appStudioProbe.mts';
import { isObject } from './mcpRunActionPolicy.mts';
import type { Obj, SpecProblem } from './appTests/testTypes.mts';

export const NODE_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const VIEWPORTS: readonly string[] = Object.freeze(['desktop', 'tablet', 'mobile']);
export const MAX_COMPONENT_STEPS = 8;
const bad = (error: string, key: string, values: Record<string, string | number>): SpecProblem => ({ error, key, values });

const onlyKeys = (o: Obj, n: number): boolean => Object.keys(o).length === n;
type JourneyKind = 'screen' | 'component';
function isTarget(value: unknown, kind: JourneyKind): value is string {
    if (typeof value !== 'string') return false;
    return kind === 'screen' ? NODE_RE.test(value) : value.length <= 160 && value.trim().length > 0;
}

/** { waitFor: { node } } or { waitFor: { text } } (either, or both). */
function readWait(w: Obj, kind: JourneyKind): ProbeStep | null {
    const { node, text } = w;
    const okNode = node === undefined || isTarget(node, kind);
    const okText = text === undefined || (typeof text === 'string' && text.length > 0 && text.length <= 200);
    const named = [node, text].filter((x) => x !== undefined).length;
    if (!okNode || !okText || named === 0 || !onlyKeys(w, named)) return null;
    return { waitFor: { ...(node !== undefined ? { node: node as string } : {}), ...(text !== undefined ? { text: text as string } : {}) } };
}

function fileStep(raw: Obj): ProbeStep | null {
    if (!onlyKeys(raw, 2)) return null;
    const { pickFiles, files, download, name } = raw;
    if (isTarget(pickFiles, 'screen') && Array.isArray(files) && files.length > 0 && files.length <= 25 && files.every(validFixture)) {
        return { pickFiles, files };
    }
    if (isTarget(download, 'screen') && validArchive(name)) return { download, name };
    return null;
}

function stepOf(raw: Obj, kind: JourneyKind): ProbeStep | null {
    if (typeof raw.click === 'string') return isTarget(raw.click, kind) && onlyKeys(raw, 1) ? { click: raw.click } : null;
    if (typeof raw.fill === 'string') return isTarget(raw.fill, kind) && typeof raw.value === 'string' && raw.value.length <= 500 && onlyKeys(raw, 2) ? { fill: raw.fill, value: raw.value } : null;
    if (kind === 'screen' && ('pickFiles' in raw || 'download' in raw)) return fileStep(raw);
    return isObject(raw.waitFor) && onlyKeys(raw, 1) ? readWait(raw.waitFor, kind) : null;
}

function readStep(raw: unknown, i: number, kind: JourneyKind): ProbeStep | SpecProblem {
    const step = isObject(raw) ? stepOf(raw, kind) : null;
    if (!step && kind === 'screen' && isObject(raw) && ('pickFiles' in raw || 'download' in raw)) {
        return bad('Choose 1–25 simple fixture names (.pdf, .csv, .txt, .json) or an expected ZIP name.', 'studio_files.fixture_error', {});
    }
    return step ?? bad(`journey[${i}] is { click: <node> }, { fill: <node>, value } or { waitFor: { node?, text? } }.`, 'studio_tests.err_journey_step', { n: i + 1 });
}

export function readJourney(raw: unknown, kind: JourneyKind = 'screen'): ProbeStep[] | SpecProblem {
    if (raw === undefined || raw === null) return [];
    const max = kind === 'screen' ? 50 : MAX_COMPONENT_STEPS;
    if (!Array.isArray(raw) || raw.length > max) return bad(`journey is a list of at most ${max} steps.`, 'studio_tests.err_journey', { max });
    const out: ProbeStep[] = [];
    for (const [i, s] of raw.entries()) {
        const step = readStep(s, i, kind);
        if ('error' in step) return step;
        out.push(step);
    }
    return out;
}
