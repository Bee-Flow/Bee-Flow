import type { ComponentInfo } from './testsApi';

/**
 * The simple form of a component test (server appStudio/appTests/kinds/component.mts): a value per
 * prop of the component, typed as a person types it, and the text it must show. Pure; the form
 * reads a spec into these texts and writes them back into the spec, keeping what it does not show
 * (mocks, other expectations).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export interface ComponentForm { values: Record<string, string>; shows: string }

const SHOWS_OP = 'contains';
const isShows = (e: unknown): boolean => isObj(e) && e.path === 'text' && e.op === SHOWS_OP;

/** A value as the text in its box: text as it is, anything else as JSON. */
function asText(v: unknown): string {
    if (v === undefined || v === null) return '';
    return typeof v === 'string' ? v : JSON.stringify(v);
}

export function formOf(spec: Obj): ComponentForm {
    const values = isObj(spec.values) ? spec.values : {};
    const shows = (Array.isArray(spec.expect) ? spec.expect : []).find(isShows) as Obj | undefined;
    return {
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

/** The spec with the form written into it, or the first prop whose box holds no value of its type. */
export function withForm(spec: Obj, component: ComponentInfo | undefined, form: ComponentForm): { spec: Obj } | { badProp: string } {
    const values: Obj = {};
    for (const prop of component?.props ?? []) {
        const read = valueOf(prop.type, form.values[prop.name] ?? '');
        if (read.bad) return { badProp: prop.name };
        if (read.value !== undefined) values[prop.name] = read.value;
    }
    const others = (Array.isArray(spec.expect) ? spec.expect : []).filter((e) => !isShows(e));
    const expect = form.shows.trim() ? [{ path: 'text', op: SHOWS_OP, value: form.shows.trim() }, ...others] : others;
    return { spec: { ...spec, values, expect: expect.length ? expect : [{ path: 'errors', op: 'isEmpty' }] } };
}
