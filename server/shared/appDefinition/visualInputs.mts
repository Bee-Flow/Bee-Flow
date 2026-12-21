/** How an individual part supplies the inputs to its declared action or destination.
 * A mapping can only read component properties or the current row. Never accept
 * an expression, an entire scope or a path into another component. */
import { acceptsValue } from './valueShape.mts';
import { knownSource, visualSources, type Sources } from './visualSources.mts';

type Obj = Record<string, unknown>;
export type InputBinding = { field: string } | { fixed: string | number | boolean };
export type InputMap = Record<string, InputBinding>;
export type InputContract = { scalar: boolean; types: Record<string, string> };
type Click = { event?: string; target?: string; inputs?: InputMap };
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const object = (v: unknown) => isObj(v) ? v : {};
const safe = (key: string) => key.length <= 100 && /^[a-zA-Z_][a-zA-Z0-9_-]*$/u.test(key) && !Object.hasOwn(Object.prototype, key);

export function validSource(field: unknown): field is string {
    if (typeof field !== 'string' || field.length > 180) return false;
    const [scope, ...keys] = field.split('.');
    return (scope === 'item' || scope === 'props') && keys.length > 0 && keys.every(safe);
}

export function validInputs(entries: unknown): entries is InputMap {
    if (!isObj(entries) || Object.keys(entries).length > 64) return false;
    return Object.entries(entries).every(([name, v]) => {
        if (!safe(name) || !isObj(v) || Object.keys(v).length !== 1) return false;
        if (Object.hasOwn(v, 'field')) return validSource(v.field);
        if (!Object.hasOwn(v, 'fixed')) return false;
        return typeof v.fixed === 'string' ? v.fixed.length <= 2000 : typeof v.fixed === 'boolean' || Number.isFinite(v.fixed);
    });
}

export function inputContract(decl: Obj, patch: Click): InputContract | null {
    const event = patch.event && object(decl.events)[patch.event];
    const target = patch.target && object(decl.targets)[patch.target];
    const shape = object(object(event).inputShape);
    if (typeof shape.type === 'string') return { scalar: true, types: { value: shape.type } };
    const fields = patch.event ? shape.fields : object(target).params;
    if (!isObj(fields)) return null;
    const types: Record<string, string> = {};
    for (const [k, type] of Object.entries(fields)) if (typeof type === 'string' && safe(k)) types[k] = type;
    return { scalar: false, types };
}

export function inputsMatch(decl: Obj, patch: Click, sources: Sources = visualSources(decl)) {
    if (!patch.inputs || !Object.keys(patch.inputs).length) return true;
    const contract = inputContract(decl, patch);
    if (!contract) return false;
    return Object.entries(patch.inputs).every(([name, mapping]) => {
        if (!Object.hasOwn(contract.types, name)) return false;
        if ('fixed' in mapping) return acceptsValue(contract.types[name], mapping.fixed)
            && (!patch.target || typeof mapping.fixed !== 'string' || mapping.fixed.length <= 200);
        return validSource(mapping.field) && knownSource(sources, mapping.field, contract.types[name]);
    });
}

/** Read the row at click time, after any filtering or sorting. */
export function readField(path: string, props: Obj, item: unknown): unknown {
    if (!validSource(path)) return undefined;
    const [scope, ...keys] = path.split('.');
    let value = scope === 'item' ? item : props;
    for (const key of keys) {
        if (!isObj(value) || !Object.hasOwn(value, key)) return undefined;
        value = value[key];
    }
    return value;
}

/** Even with a whole row in scope, a typed call only receives the specified fields. */
export function mappedInput(contract: InputContract, inputs: InputMap | undefined, props: Obj, row: unknown): unknown {
    const result: Obj = {};
    for (const [name, type] of Object.entries(contract.types)) {
        const input = inputs?.[name];
        const from = input && 'field' in input ? input.field : Object.hasOwn(object(row), name) ? 'item.' + name : 'props.' + name;
        const v = input && 'fixed' in input ? input.fixed : readField(from, props, row);
        if (!acceptsValue(type, v)) return undefined;
        result[name] = v;
    }
    return contract.scalar ? result.value : result;
}
