import { typedRows } from './componentRows';
import { stepOf, stepReady, stepSpec, type JourneyStep } from './screenSpec';
import type { ComponentInfo } from './testsApi';

/**
 * The simple form of a component test (server appStudio/appTests/kinds/component.mts): a value per
 * prop of the component, typed as a person types it, and the text it must show. Pure; the form
 * reads a spec into these texts and writes them back into the spec, keeping what it does not show
 * (mocks, other expectations).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export interface ComponentForm {
    values: Record<string, string>;
    shows: string;
    journey: JourneyStep[];
    viewport: string;
    fits: boolean;
    replies: Record<string, string>;
    calls: string[];
}

function emitted(e: unknown): e is { value: string } {
    return isObj(e) && e.path === 'calls' && e.op === 'contains' && typeof e.value === 'string' && e.value.startsWith('emit:');
}

const SHOWS_OP = 'contains';
const isShows = (e: unknown): boolean => isObj(e) && e.path === 'text' && e.op === SHOWS_OP;
const isFit = (e: unknown): boolean => isObj(e) && e.path === 'layout' && e.op === 'fits';

/** A value as the text in its box: text as it is, anything else as JSON. */
function asText(v: unknown): string {
    if (v === undefined || v === null) return '';
    return typeof v === 'string' ? v : JSON.stringify(v);
}

export function formOf(spec: Obj): ComponentForm {
    const values = isObj(spec.values) ? spec.values : {};
    const expect = Array.isArray(spec.expect) ? spec.expect : [];
    const shows = expect.find(isShows) as Obj | undefined;
    const replies = isObj(spec.mocks) && isObj(spec.mocks.events) ? spec.mocks.events : {};
    return {
        journey: (Array.isArray(spec.journey) ? spec.journey : []).map(stepOf).filter((s): s is JourneyStep => s !== null),
        viewport: typeof spec.viewport === 'string' ? spec.viewport : 'desktop',
        fits: expect.some(isFit),
        replies: Object.fromEntries(Object.entries(replies).map(([k, v]) => [k, asText(v)])),
        calls: expect.filter(emitted).map(e => e.value.slice('emit:'.length)),
        values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, asText(v)])),
        shows: typeof shows?.value === 'string' ? shows.value : '',
    };
}

/** The text of one box as the value of its prop's type; `bad` when it cannot be one. */
export function valueOf(type: string, text: string): { value?: unknown; bad?: true } {
    const raw = text.trim();
    if (!raw) return {};
    if (type === 'int' || type === 'number') {
        const n = Number(raw);
        return Number.isFinite(n) && (type === 'number' || Number.isInteger(n)) ? { value: n } : { bad: true };
    }
    if (type === 'boolean') return raw === 'true' || raw === 'false' ? { value: raw === 'true' } : { bad: true };
    if (type === 'binding' || type === 'stringList') {
        try {
            const parsed: unknown = JSON.parse(raw);
            return Array.isArray(parsed) ? { value: parsed } : { bad: true };
        } catch {
            return { bad: true };
        }
    }
    return { value: text };
}

function expectations(spec: Obj, form: ComponentForm) {
    // Only the first text check is shown in this form. Preserve additional assertions from the builder.
    const all = Array.isArray(spec.expect) ? spec.expect : [];
    const primary = all.findIndex(isShows);
    const others = all.filter((e, i) => i !== primary && !emitted(e) && !isFit(e));
    const shows = form.shows.trim();
    const expect = [
        ...(shows ? [{ path: 'text', op: SHOWS_OP, value: shows }] : []),
        ...form.calls.map(name => ({ path: 'calls', op: 'contains', value: 'emit:' + name })),
        ...others,
    ];
    if (!expect.length) expect.push({ path: 'errors', op: 'isEmpty' });
    if (form.fits) expect.push({ path: 'layout', op: 'fits' });
    return expect;
}

function withReplies(spec: Obj, form: ComponentForm): Obj {
    const mocks = isObj(spec.mocks) ? spec.mocks : {};
    const events = isObj(mocks.events) ? { ...mocks.events } : {};
    for (const [name, reply] of Object.entries(form.replies)) {
        if (asText(events[name]) === reply) continue;
        if (reply) events[name] = reply;
        else delete events[name];
    }
    if (!Object.keys(events).length && !mocks.events) return {};
    return { mocks: { ...mocks, events } };
}

/** The saved spec retains typed mock answers, additional assertions and query data. */
export function withForm(spec: Obj, component: ComponentInfo | undefined, form: ComponentForm): { spec: Obj } | { badProp: string } | { missing: 'journey' } {
    if (form.journey.some(step => !stepReady(step))) return { missing: 'journey' };
    const values: Obj = {};
    for (const prop of component?.props ?? []) {
        const text = form.values[prop.name] ?? '';
        const read = prop.type === 'binding' && prop.columns ? typedRows(text, prop.columns) : valueOf(prop.type, text);
        if (read.bad) return { badProp: prop.name };
        if (read.value !== undefined) values[prop.name] = read.value;
    }
    const { journey: _j, viewport: _v, ...rest } = spec;
    return { spec: {
        ...rest, values, ...withReplies(spec, form), expect: expectations(spec, form),
        ...(form.viewport !== 'desktop' ? { viewport: form.viewport } : {}),
        ...(form.journey.length ? { journey: form.journey.map(stepSpec) } : {}),
    } };
}
