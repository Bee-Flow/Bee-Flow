/**
 * The simple form of a screen test (server appStudio/appTests/kinds/screen.mts): which screen, who
 * looks, how big the window is, the journey of steps, the text the page must show, and the two
 * comparisons (the buttons the role sees against what it may run, and the approved look). Pure; the
 * form reads a spec into these parts and writes them back into the spec, keeping what it does not
 * show (the mocked answers, the rows a test gives itself, other expectations).
 */

import { validArchive, validFixture } from '@shared/appDefinition/localFiles.mjs';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** One part of a screen a journey can name. */
export interface ScreenNodeInfo { id: string; type: string; label: string }
export interface ScreenInfo { id: string; name: string; nodes: ScreenNodeInfo[] }
export interface PersonaInfo { key: string; label: string; role: string | null }

export type StepKind = 'click' | 'fill' | 'waitNode' | 'waitText' | 'pickFiles' | 'download';
export interface JourneyStep { kind: StepKind; node: string; value: string }

export interface ScreenForm {
    screenId: string;
    as: string;
    viewport: string;
    journey: JourneyStep[];
    shows: string;
    reach: boolean;
    baseline: boolean;
}

export const VIEWPORTS = ['desktop', 'tablet', 'mobile'] as const;

const isShows = (e: unknown): boolean => isObj(e) && e.path === 'dom.text' && e.op === 'contains';

export function stepOf(raw: unknown): JourneyStep | null {
    if (!isObj(raw)) return null;
    if (typeof raw.click === 'string') return { kind: 'click', node: raw.click, value: '' };
    if (typeof raw.fill === 'string') return { kind: 'fill', node: raw.fill, value: typeof raw.value === 'string' ? raw.value : '' };
    if (typeof raw.pickFiles === 'string' && Array.isArray(raw.files)) return { kind: 'pickFiles', node: raw.pickFiles, value: raw.files.join(', ') };
    if (typeof raw.download === 'string' && typeof raw.name === 'string') return { kind: 'download', node: raw.download, value: raw.name };
    if (isObj(raw.waitFor)) {
        if (typeof raw.waitFor.node === 'string') return { kind: 'waitNode', node: raw.waitFor.node, value: typeof raw.waitFor.text === 'string' ? raw.waitFor.text : '' };
        if (typeof raw.waitFor.text === 'string') return { kind: 'waitText', node: '', value: raw.waitFor.text };
    }
    return null;
}

/** The form a spec shows. */
export function screenFormOf(screenId: string, spec: Obj): ScreenForm {
    const shows = (Array.isArray(spec.expect) ? spec.expect : []).find(isShows) as Obj | undefined;
    return {
        screenId,
        as: typeof spec.as === 'string' ? spec.as : '',
        viewport: typeof spec.viewport === 'string' ? spec.viewport : 'desktop',
        journey: (Array.isArray(spec.journey) ? spec.journey : []).map(stepOf).filter((s): s is JourneyStep => s !== null),
        shows: typeof shows?.value === 'string' ? shows.value : '',
        reach: spec.reach === true,
        baseline: spec.baseline === true,
    };
}

export function stepSpec(s: JourneyStep): Obj {
    if (s.kind === 'click') return { click: s.node };
    if (s.kind === 'fill') return { fill: s.node, value: s.value };
    if (s.kind === 'pickFiles') return { pickFiles: s.node, files: s.value.split(',').map(name => name.trim()) };
    if (s.kind === 'download') return { download: s.node, name: s.value.trim() };
    return s.kind === 'waitNode' ? { waitFor: { node: s.node, ...(s.value ? { text: s.value } : {}) } } : { waitFor: { text: s.value } };
}

/** A step is done when it names its part (a wait for a text, the text). */
export function stepReady(s: JourneyStep): boolean {
    if (s.kind === 'download') return !!s.node.trim() && validArchive(s.value.trim());
    if (s.kind === 'pickFiles') {
        const files = s.value.split(',').map(name => name.trim());
        return !!s.node.trim() && files.length <= 25 && files.every(validFixture);
    }
    return s.kind === 'waitText' ? !!s.value.trim() : !!s.node.trim();
}

/** The spec with the form written into it, or why the form cannot be saved yet. */
export function withScreenForm(spec: Obj, form: ScreenForm): { spec: Obj } | { missing: 'journey' | 'checks' } {
    if (form.journey.some((s) => !stepReady(s))) return { missing: 'journey' };
    // The form edits the first text check. Retain every other assertion added by a tool.
    const all = Array.isArray(spec.expect) ? spec.expect : [];
    const first = all.findIndex(isShows);
    const others = all.filter((_, i) => i !== first);
    const shows = form.shows.trim();
    const expect = [...(shows ? [{ path: 'dom.text', op: 'contains', value: shows }] : []), ...others];
    if (!expect.length && !form.baseline) return { missing: 'checks' };
    const { as: _as, viewport: _v, journey: _j, reach: _r, baseline: _b, expect: _e, ...rest } = spec;
    return {
        spec: {
            ...rest,
            ...(form.as ? { as: form.as } : {}),
            ...(form.viewport && form.viewport !== 'desktop' ? { viewport: form.viewport } : {}),
            journey: form.journey.map(stepSpec),
            expect,
            ...(form.reach ? { reach: true } : {}),
            ...(form.baseline ? { baseline: true } : {}),
        },
    };
}
