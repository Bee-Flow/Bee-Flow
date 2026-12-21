/**
 * The schema of an app's code components, as the definition holds it: `codeComponents`, one entry
 * per component, and `code`, the pin on the code tree and the build that go with it. The code
 * itself is stored next to the definition (stores/studioAppCode); the definition holds only what
 * the synchronous canonicalizer, the validator and the phone can check.
 *
 *   codeComponents: {
 *     OrderTimeline: {
 *       label, category?, icon?, description?,
 *       entry: 'components/OrderTimeline/index.tsx',
 *       props:   { orders: { type: 'binding', bindingKinds: ['records'], shape: { table: 'tbl_orders' } },
 *                  title:  { type: 'string', default: 'Orders' },
 *                  tone:   { type: 'enum', values: ['calm', 'loud'] } },
 *       events:  { approve: { returns: true }, select: {} },
 *       queries: { ... },            the reads a component asks for by name (the broker's)
 *       vars:    { selection: { write: true } },
 *       targets: { detail: {} },
 *       public: false, phone: 'notice' | 'hide',
 *     },
 *   }
 *   code: { tree: 'sha256:<hex>', build?: 'sha256:<hex>', schema?: 'sha256:<hex>', bundle?: 'sha256:<hex>' }
 *
 * `schema` is the hash of the canonical `codeComponents` the build was made for (schemaHash): a
 * definition whose components changed since is stale without asking the store. Both keys are
 * cleaned here (definitionKeys/code.js, definitionKeys/codeComponents.js are thin registry files).
 * Cleaning drops what cannot be a declaration and says so; what an INSTANCE carries is left as
 * it is and judged by validate/codeComponentChecks.mts (drift is an error, never a repair).
 */

import { hashRef, isComponentName, isHashRef, isMemberName } from './codeNames.mts';
export { hashRef, isComponentName, isHashRef, isMemberName } from './codeNames.mts';
import { cleanDesign } from '../../shared/appDefinition/visualDesign.mts';
import { canonLibraryPins } from './libraryPins.mts';

type Obj = Record<string, unknown>;
type Push = (code: string, path: string, message: string) => void;

export const PROP_TYPES: readonly string[] = Object.freeze(['string', 'int', 'number', 'boolean', 'enum', 'icon', 'url', 'markdown', 'stringList', 'binding', 'variable']);
export const BINDING_SHAPE_KINDS: readonly string[] = Object.freeze(['records', 'measures']);
export const PHONE_MODES: readonly string[] = Object.freeze(['notice', 'hide']);
export const SHAPE_FIELD_TYPES: readonly string[] = Object.freeze(['string', 'number', 'boolean', 'date', 'json', 'string[]']);
export const COMPONENTS_DIR = 'components/';
const TEXT_MAX = 400;
export function isObject(v: unknown): v is Obj {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function text(v: unknown, max = TEXT_MAX): string | undefined {
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

/** A JSON-safe copy of a plain value (strings, numbers, booleans, null, lists, objects), or undefined. */
export function jsonValue(v: unknown, depth = 0): unknown {
    if (depth > 8) return undefined;
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (Array.isArray(v)) return v.map((x) => jsonValue(x, depth + 1)).filter((x) => x !== undefined);
    if (isObject(v)) {
        const out: Obj = {};
        for (const [k, x] of Object.entries(v)) {
            const c = jsonValue(x, depth + 1);
            if (c !== undefined) out[k] = c;
        }
        return out;
    }
    return undefined;
}

/** The shape a binding prop or a query declares: `{ table }`, `{ fields }` or `{ measures, by }`. */
function cleanShape(raw: unknown, push: Push, path: string): Obj | undefined {
    if (!isObject(raw)) {
        push('codeComponents.shape_missing', path, 'A binding prop declares the shape its code sees: { table: "<tableId>" } or { fields: { name: "string", ... } } — dropped.');
        return undefined;
    }
    if (typeof raw.table === 'string' && raw.table) return { table: raw.table.slice(0, 120) };
    if (isObject(raw.fields)) {
        const fields: Obj = {};
        for (const [k, t] of Object.entries(raw.fields)) {
            if (isMemberName(k) && typeof t === 'string' && SHAPE_FIELD_TYPES.includes(t)) fields[k] = t;
            else push('codeComponents.shape_field_invalid', `${path}.fields.${k}`, `A shape field is a name and one of ${SHAPE_FIELD_TYPES.join(', ')} — dropped.`);
        }
        return Object.keys(fields).length ? { fields } : undefined;
    }
    if (Array.isArray(raw.measures)) {
        const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0).map((x) => x.slice(0, 120)) : []);
        return { measures: names(raw.measures), by: names(raw.by) };
    }
    push('codeComponents.shape_invalid', path, 'The shape is { table }, { fields } or { measures, by } — dropped.');
    return undefined;
}

/** label, description and required of a prop. */
function propBasics(raw: Obj): Obj {
    const out: Obj = { type: raw.type };
    const label = text(raw.label, 80);
    if (label) out.label = label;
    const description = text(raw.description);
    if (description) out.description = description;
    if (raw.required === true) out.required = true;
    return out;
}

function cleanProp(raw: unknown, push: Push, path: string): Obj | undefined {
    if (!isObject(raw) || typeof raw.type !== 'string' || !PROP_TYPES.includes(raw.type)) {
        push('codeComponents.prop_type_invalid', path, `A prop has a type, one of ${PROP_TYPES.join(', ')} — dropped.`);
        return undefined;
    }
    const out = propBasics(raw);
    if (raw.type === 'enum') {
        const values = Array.isArray(raw.values) ? raw.values.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 80) : [];
        if (!values.length) {
            push('codeComponents.enum_values_missing', `${path}.values`, 'An enum prop lists its values — dropped.');
            return undefined;
        }
        out.values = [...new Set(values)];
    }
    if (raw.type === 'binding') {
        const kinds = Array.isArray(raw.bindingKinds) ? raw.bindingKinds.filter((k): k is string => typeof k === 'string' && BINDING_SHAPE_KINDS.includes(k)) : [];
        out.bindingKinds = kinds.length ? [...new Set(kinds)] : ['records'];
        const shape = cleanShape(raw.shape, push, `${path}.shape`);
        if (!shape) return undefined;
        out.shape = shape;
    }
    if (raw.default !== undefined && raw.type !== 'binding') {
        const d = jsonValue(raw.default);
        if (d !== undefined) out.default = d;
    }
    return out;
}

/** A map of member name -> cleaned member; `member` cleans one value (undefined drops it). */
function cleanMembers(raw: unknown, push: Push, path: string, member: (v: unknown, p: string) => Obj | undefined): Obj {
    const out: Obj = {};
    if (raw === undefined) return out;
    if (!isObject(raw)) {
        push('codeComponents.members_invalid', path, 'Must be an object of name -> declaration — dropped.');
        return out;
    }
    for (const [name, v] of Object.entries(raw)) {
        if (!isMemberName(name)) {
            push('codeComponents.member_name_invalid', `${path}.${name}`, 'A name is a plain identifier (letters, digits, _), not children, key, ref or emit — dropped.');
            continue;
        }
        const c = member(v, `${path}.${name}`);
        if (c) out[name] = c;
    }
    return out;
}

/** The types a query parameter may have; `cursor` marks a query that pages (the broker passes the cursor on). */
export const QUERY_PARAM_TYPES: readonly string[] = Object.freeze(['string', 'number', 'boolean', 'date', 'cursor']);

/** The kind of read a shape stands for: `measures` for { measures, by }, else `records`. */
export function shapeKind(shape: unknown): 'records' | 'measures' {
    return isObject(shape) && Array.isArray(shape.measures) ? 'measures' : 'records';
}

/**
 * A declared query: the parameters its code passes by name and the shape of the rows it gets.
 *   search: { params: { q: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } }
 * What it reads is the instance's (props.queries): the code only names it.
 */
function cleanQuery(raw: unknown, push: Push, path: string): Obj | undefined {
    if (!isObject(raw)) {
        push('codeComponents.query_invalid', path, 'A query is { params?, shape } — dropped.');
        return undefined;
    }
    const shape = cleanShape(raw.shape, push, `${path}.shape`);
    if (!shape) return undefined;
    const params: Obj = {};
    for (const [name, type] of Object.entries(isObject(raw.params) ? raw.params : {})) {
        if (isMemberName(name) && typeof type === 'string' && QUERY_PARAM_TYPES.includes(type)) params[name] = type;
        else push('codeComponents.query_param_invalid', `${path}.params.${name}`, `A query parameter is a name and one of ${QUERY_PARAM_TYPES.join(', ')} — dropped.`);
    }
    const out: Obj = { params, shape };
    const description = text(raw.description);
    if (description) out.description = description;
    return out;
}

const plainMember = (keys: string[]) => (v: unknown): Obj => {
    const out: Obj = {};
    if (!isObject(v)) return out;
    for (const k of keys) if (v[k] === true) out[k] = true;
    const description = text(v.description);
    if (description) out.description = description;
    return out;
};

const eventSettings = plainMember(['returns']);

/** Keep the app's own wording for Logic and the inspector. Only the event name is used for wiring. */
function eventMember(v: unknown, push: Push, path: string): Obj {
    const out = eventSettings(v);
    const label = isObject(v) && text(v.label, 80);
    if (label) out.label = label;
    if (isObject(v) && v.inputShape !== undefined) out.inputShape = cleanResultShape(v.inputShape, push, `${path}.inputShape`);
    if (isObject(v) && v.resultShape !== undefined) {
        out.resultShape = cleanResultShape(v.resultShape, push, `${path}.resultShape`);
        if (out.resultShape) out.returns = true;
    }
    return out;
}

function routeParams(v: unknown, push: Push, path: string) {
    const params: Obj = {};
    if (!isObject(v)) {
        push('codeComponents.route_invalid', path, 'Route parameters must have names and types.');
        return params;
    }
    for (const [name, type] of Object.entries(v)) {
        if (isMemberName(name) && (type === 'string' || type === 'number')) params[name] = type;
        else push('codeComponents.route_invalid', path, 'Route parameters must be named strings or numbers.');
    }
    return params;
}

function variableMember(v: unknown, push: Push, path: string): Obj {
    const out = plainMember(['write'])(v);
    if (isObject(v) && v.type !== undefined) {
        if (typeof v.type === 'string' && SHAPE_FIELD_TYPES.includes(v.type)) out.type = v.type;
        else push('codeComponents.var_type_invalid', path, 'Specify a supported value type.');
    }
    return out;
}

function targetMember(v: unknown, push: Push, path: string): Obj {
    const out = plainMember([])(v);
    if (isObject(v) && v.params !== undefined) out.params = routeParams(v.params, push, path);
    if (isObject(v) && text(v.label, 80)) out.label = text(v.label, 80);
    return out;
}

/** A path inside the code tree: relative, `/`-separated, no `.` or `..` segment, no leading `/`. */
export function isTreePath(p: unknown): p is string {
    if (typeof p !== 'string' || !p || p.length > 200 || p.startsWith('/') || p.includes('\\') || p.includes('\0')) return false;
    return p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

function visualSettings(raw: Obj, push: Push, path: string): Obj {
    if (raw.visual !== true) return {};
    const design = cleanDesign(raw.design, push, `${path}.design`);
    return design ? { visual: true, design } : { visual: true };
}

function cleanComponent(name: string, raw: unknown, push: Push): Obj | undefined {
    const path = `codeComponents.${name}`;
    if (!isObject(raw)) {
        push('codeComponents.entry_invalid', path, 'A code component is an object — dropped.');
        return undefined;
    }
    const entry = typeof raw.entry === 'string' ? raw.entry : `${COMPONENTS_DIR}${name}/index.tsx`;
    if (!isTreePath(entry) || !(entry.endsWith('.tsx') || entry.endsWith('.ts'))) {
        push('codeComponents.entry_path_invalid', `${path}.entry`, 'entry is the path of a .tsx file in the code tree, such as components/<Name>/index.tsx — dropped.');
        return undefined;
    }
    const out: Obj = { label: text(raw.label, 80) || name };
    for (const key of ['category', 'icon']) {
        const v = text(raw[key], 40);
        if (v) out[key] = v;
    }
    const description = text(raw.description);
    if (description) out.description = description;
    out.entry = entry;
    Object.assign(out, visualSettings(raw, push, path));
    out.props = cleanMembers(raw.props, push, `${path}.props`, (v, p) => cleanProp(v, push, p));
    out.events = cleanMembers(raw.events, push, `${path}.events`, (v, p) => eventMember(v, push, p));
    const queries = cleanMembers(raw.queries, push, `${path}.queries`, (v, p) => cleanQuery(v, push, p));
    if (Object.keys(queries).length) out.queries = queries;
    out.vars = cleanMembers(raw.vars, push, `${path}.vars`, (v, p) => variableMember(v, push, p));
    out.targets = cleanMembers(raw.targets, push, `${path}.targets`, (v, p) => targetMember(v, push, p));
    if (raw.routeParams !== undefined) out.routeParams = routeParams(raw.routeParams, push, `${path}.routeParams`);
    out.public = raw.public === true;
    out.phone = typeof raw.phone === 'string' && PHONE_MODES.includes(raw.phone) ? raw.phone : 'notice';
    return out;
}

/** The canonical `codeComponents`, or undefined (the key is left out) when nothing usable is there. */
export function canonCodeComponents(value: unknown, push: Push): Obj | undefined {
    if (!isObject(value)) {
        push('codeComponents.invalid', 'codeComponents', 'codeComponents is an object of component name -> declaration — dropped.');
        return undefined;
    }
    const out: Obj = {};
    for (const name of Object.keys(value).sort()) {
        if (!isComponentName(name)) {
            push('codeComponents.name_invalid', `codeComponents.${name}`, 'A component name is PascalCase letters and digits, such as OrderTimeline — dropped.');
            continue;
        }
        const c = cleanComponent(name, value[name], push);
        if (c) out[name] = c;
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * An action's `resultShape` (componentSpecs/actionSpecsResult.js): `{ fields: { name: type } }` or
 * `{ type }`, each type one of SHAPE_FIELD_TYPES; undefined (dropped, said) for anything else.
 */
export function cleanResultShape(raw: unknown, push: Push, path: string): Obj | undefined {
    const drop = (): undefined => {
        push('action.result_shape_invalid', path, `resultShape is { fields: { name: type } } or { type }, each type one of ${SHAPE_FIELD_TYPES.join(', ')} — dropped.`);
        return undefined;
    };
    if (!isObject(raw)) return drop();
    if (typeof raw.type === 'string') return SHAPE_FIELD_TYPES.includes(raw.type) ? { type: raw.type } : drop();
    if (!isObject(raw.fields)) return drop();
    const fields: Obj = {};
    for (const [k, t] of Object.entries(raw.fields)) {
        if (isMemberName(k) && typeof t === 'string' && SHAPE_FIELD_TYPES.includes(t)) fields[k] = t;
        else push('action.result_shape_invalid', `${path}.fields.${k}`, `A result field is a name and one of ${SHAPE_FIELD_TYPES.join(', ')} — dropped.`);
    }
    return Object.keys(fields).length ? { fields } : drop();
}

/** The canonical code pin, or undefined. */
export function canonCodePin(value: unknown, push: Push): Obj | undefined {
    if (!isObject(value) || !isHashRef(value.tree)) {
        push('code.invalid', 'code', 'code is { tree: "sha256:<hex>", build?, schema?, bundle? }, written by the server — dropped.');
        return undefined;
    }
    const out: Obj = { tree: value.tree };
    if (isHashRef(value.build)) out.build = value.build;
    if (isHashRef(value.schema)) out.schema = value.schema;
    if (isHashRef(value.bundle)) out.bundle = value.bundle;
    if (value.libraries !== undefined) {
        const libraries = canonLibraryPins(value.libraries, push);
        if (libraries) out.libraries = libraries;
    }
    return out;
}

/** The hash of a canonical `codeComponents` (sorted keys), the `schema` of a build made for it. */
export function schemaHash(codeComponents: unknown): string {
    const sorted = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(sorted);
        if (!isObject(v)) return v;
        const out: Obj = {};
        for (const k of Object.keys(v).sort()) out[k] = sorted(v[k]);
        return out;
    };
    // Visual edits flow through props like a changed value. The app version
    // tracks them, the bundle and generated types do not change.
    const components: Obj = { ...(isObject(codeComponents) ? codeComponents : {}) };
    for (const [name, decl] of Object.entries(components)) {
        if (isObject(decl) && decl.visual === true && decl.design) {
            const schema = { ...decl };
            delete schema.design;
            components[name] = schema;
        }
    }
    return hashRef(JSON.stringify(sorted(components)));
}

/** The declaration of one component in a definition, or null. */
export function componentDecl(def: unknown, name: unknown): Obj | null {
    if (!isObject(def) || !isObject(def.codeComponents) || typeof name !== 'string') return null;
    const decl = def.codeComponents[name];
    return isObject(decl) ? decl : null;
}

/** Every code_component node anywhere in a definition (a deep walk), with its props. */
export function codeComponentNodes(value: unknown): Array<{ node: Obj; props: Obj }> {
    const out: Array<{ node: Obj; props: Obj }> = [];
    const seen = new Set<unknown>();
    const visit = (v: unknown): void => {
        if (v === null || typeof v !== 'object' || seen.has(v)) return;
        seen.add(v);
        if (Array.isArray(v)) { for (const x of v) visit(x); return; }
        const obj = v as Obj;
        if (obj.type === 'code_component') out.push({ node: obj, props: isObject(obj.props) ? obj.props : {} });
        for (const child of Object.values(obj)) visit(child);
    };
    visit(isObject(value) ? value.screens : undefined);
    return out;
}

/** The plain map an instance holds under values, events, queries, vars or targets (objectShape codeValues). */
export function cleanCodeValues(raw: unknown, push: Push, path: string): Obj | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (!isObject(raw)) {
        push('code_component.values_invalid', path, 'Must be an object of name -> value — dropped.');
        return undefined;
    }
    const out = jsonValue(raw) as Obj;
    return Object.keys(out).length ? out : undefined;
}
