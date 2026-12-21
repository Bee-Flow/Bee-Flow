/** Portable value contracts for actions and visual component inputs. Optional
 * fields are represented by a declared, nullable member only on the result side. */
type Obj = Record<string, unknown>;
const isRecord = (x: unknown): x is Obj => {
    if (!x || typeof x !== 'object') return false;
    const proto = Object.getPrototypeOf(x);
    return proto === Object.prototype || proto === null;
};
const object = (x: unknown): Obj => isRecord(x) ? x : {};

const utf8 = new TextEncoder();
const stringBytes = (s: string) => utf8.encode(JSON.stringify(s)).length;

/** UTF-8 bytes of a JSON value, or null for a value JSON would change or drop.
 * A structured clone may share records. Count each occurrence without expanding
 * the entire graph into a string. Optional query fields can be absent. */
export function jsonValueBytes(input: unknown, optionalFields = false): number | null {
    const levels: WeakMap<object, number>[] = [];
    function size(v: unknown, depth: number): number {
        if (depth > 32) return NaN;
        if (v === null || typeof v === 'boolean' || Number.isFinite(v)) return String(v).length;
        if (typeof v === 'string') return stringBytes(v);
        if (!Array.isArray(v) && !isRecord(v)) return NaN;
        const memo = levels[depth] ??= new WeakMap();
        const previous = memo.get(v);
        if (previous !== undefined) return previous;
        const bytes = entriesSize(v, depth + 1);
        memo.set(v, bytes);
        return bytes;
    }
    function entriesSize(v: Obj | unknown[], depth: number): number {
        const keys = Object.keys(v);
        const list = Array.isArray(v);
        if (list && keys.length !== v.length) return NaN;
        let bytes = 2;
        for (const [i, key] of keys.entries()) {
            if (list && key !== String(i)) return NaN;
            const item = (v as Obj)[key];
            if (!list && optionalFields && item === undefined) continue;
            if (bytes > 2) bytes++; // comma
            if (!list) bytes += stringBytes(key) + 1;
            bytes += size(item, depth);
            if (!Number.isFinite(bytes)) break;
        }
        return bytes;
    }
    const bytes = size(input, 0);
    return Number.isFinite(bytes) ? bytes : null;
}

export function acceptsValue(type: unknown, v: unknown): boolean {
    switch (type) {
        case 'date':
        case 'string': return typeof v === 'string';
        case 'boolean': return typeof v === 'boolean';
        case 'number': return Number.isFinite(v);
        case 'string[]': return Array.isArray(v) && v.every(item => typeof item === 'string');
        case 'json': return jsonValueBytes(v) !== null;
        default: return false;
    }
}

export function acceptsShape(shape: unknown, value: unknown): boolean {
    if (shape === undefined) return true;
    if (!isRecord(shape)) return false;
    if (!isRecord(shape.fields)) return acceptsValue(shape.type, value);
    if (!isRecord(value)) return false;
    const entries = Object.entries(shape.fields);
    return entries.length === Object.keys(value).length
        && entries.every(([key, type]) => Object.hasOwn(value, key) && acceptsValue(type, value[key]));
}

export function sameShape(expected: unknown, actual: unknown) {
    if (!isRecord(expected) || !isRecord(actual)) return false;
    if (expected.type) return actual.type === expected.type;
    const fields = object(actual.fields);
    const entries = Object.entries(object(expected.fields));
    return entries.length === Object.keys(fields).length && entries.every(([key, type]) => Object.hasOwn(fields, key) && fields[key] === type);
}

/** Check the root action before any browser or server step runs. */
export function actionAccepts(def: unknown, id: string, value: unknown): boolean {
    const action = object(object(object(def).actions)[id]);
    return acceptsShape(action.inputShape, value);
}

type ActionInput = { ok: true; value: unknown } | { ok: false };

/** A nested action never inherits the caller's trigger value. The resolved
 * parameters are its one source of input in the editor, walker and HTTP step. */
export function calledInput(action: unknown, params: unknown): ActionInput {
    const shape = object(action).inputShape;
    if (shape === undefined) return { ok: true, value: undefined };
    const fields = object(params);
    const record = isRecord(object(shape).fields);
    if (!record && (!Object.hasOwn(fields, 'value') || Object.keys(fields).length !== 1)) return { ok: false };
    const value = record ? fields : fields.value;
    return acceptsShape(shape, value) ? { ok: true, value } : { ok: false };
}

export function stepInput(def: unknown, rootId: string, ownerId: string, body: unknown): ActionInput {
    const { value, params } = object(body);
    if (rootId !== ownerId) return calledInput(object(object(def).actions)[ownerId], params);
    return actionAccepts(def, rootId, value) ? { ok: true, value } : { ok: false };
}

export const INVALID_ACTION_INPUT = { code: 'action_input_invalid', error: 'The input does not match this action. Check the fields and try again.' } as const;

export function projectRouteParams(declared: unknown, raw: unknown) {
    const out: Record<string, string | number> = {};
    if (!isRecord(raw)) return out;
    for (const [k, type] of Object.entries(object(declared))) {
        if (!Object.hasOwn(raw, k)) continue;
        // A shared hash link carries only strings. Restore just canonical numbers
        // declared by this screen. Keep textual identifiers such as "007" intact.
        const entry = raw[k];
        const v = type === 'number' && typeof entry === 'string' && String(Number(entry)) === entry ? Number(entry) : entry;
        if (acceptsValue(type, v) && (typeof v === 'number' || typeof v === 'string')) out[k] = v;
    }
    return out;
}
