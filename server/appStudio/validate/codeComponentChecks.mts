/**
 * App Studio validator: every placed code component against the schema its app declares
 * (`codeComponents`, code/codeComponents.mts), and the code pin against that schema.
 *
 * Drift is reported, never repaired: the canonicalizer keeps what an instance holds as it is, and
 * a value that no longer fits the schema is a finding here.
 *
 *   code_component.unknown           the instance names no declared component
 *   code_component.value_unknown     a value, variable or target the component does not declare
 *   code_component.required_missing  a required prop without a value (and without a default); a
 *                                    warning on a human draft save (opts.dataRefsAsWarnings)
 *   code_component.event_undeclared  an event the component does not declare
 *   code_component.binding_kind      a binding prop bound with another kind than it declares, or a
 *                                    data binding under a prop that is not a binding
 *   code_component.enum_value        an enum prop with a value it does not list
 *   code_component.shape_mismatch    the bound table is not the declared one, or lacks a declared
 *                                    field (or has it with another type); a warning on a human
 *                                    draft save (opts.dataRefsAsWarnings)
 *   code_component.raw_table         a binding on a raw table (never: raw data is the warehouse's),
 *                                    under any prop
 *   code_component.public_screen     a component that is not public, placed on a public screen
 *   (queries, public code, outbound events, result shapes: ./codeCapabilityChecks.mts)
 *   code.not_built                  components are declared, but there is no build
 *   code.build_stale                 the build was made for other component schemas
 *
 * The build's own state (red, or stale against the data model) is the publish gate's question
 * (code/publishGate.mts): it needs the store.
 */

import { createRequire } from 'node:module';
import { BINDING_SHAPE_KINDS, codeComponentNodes, componentDecl, isObject, schemaHash } from '../code/codeComponents.mts';
import { checkPublicDeclaration, checkPublicInstance, checkQueries, checkResultShapes } from './codeCapabilityChecks.mts';

const nodeRequire = createRequire(import.meta.url);
const { DATA_BINDING_KINDS } = nodeRequire('../collectDataBindings') as { DATA_BINDING_KINDS: Set<string> };
/** The binding kinds that fetch rows: what the host resolves and hands to the code. */
const DATA_KINDS: ReadonlySet<string> = new Set([...DATA_BINDING_KINDS, ...BINDING_SHAPE_KINDS]);

/** The validator's own binding check (./bindings.js), handed in by validate.js so this module stays out of its import cycle. */
export type ValidateBinding = (key: string, value: unknown, path: string, ctx: unknown) => void;

type Obj = Record<string, unknown>;
type Finding = { code: string; severity: string; path: string; message: string; hint: string };
export interface CodeCheckCtx {
    pushE: (f: Finding) => void;
    pushW: (f: Finding) => void;
    actionIds: Set<string>;
    screenIds: Set<string>;
}

/** A field type of the data model as a shape type (code/codeComponents.mts SHAPE_FIELD_TYPES). */
const SHAPE_OF_FIELD: Readonly<Record<string, string>> = Object.freeze({
    text: 'string', richtext: 'string', select: 'string', user: 'string', relation: 'string',
    number: 'number', autonumber: 'number', rollup: 'number',
    bool: 'boolean', date: 'date', datetime: 'date', multiselect: 'string[]',
});

function tableOf(dataModel: unknown, tableId: unknown): Obj | null {
    if (!isObject(dataModel) || !Array.isArray(dataModel.tables)) return null;
    return (dataModel.tables.find((t) => isObject(t) && (t.id === tableId || t.key === tableId)) as Obj | undefined) || null;
}

function finding(code: string, path: string, message: string, hint: string, severity = 'error'): Finding {
    return { code, severity, path, message, hint };
}

/** Whether `table` has every field of a `{ fields }` shape, with that type. The first miss, or null. */
function fieldsMiss(table: Obj, fields: Obj): string | null {
    const have = new Map<string, string>();
    for (const f of Array.isArray(table.fields) ? table.fields : []) {
        if (isObject(f) && typeof f.key === 'string') have.set(f.key, SHAPE_OF_FIELD[String(f.type)] || 'json');
    }
    for (const [name, type] of Object.entries(fields)) {
        if (name === 'id') continue;
        const got = have.get(name);
        if (got === undefined) return `has no field "${name}"`;
        if (type !== 'json' && got !== type) return `has "${name}" as ${got}, the component reads ${type}`;
    }
    return null;
}

/** Every data binding (a binding that fetches rows: record, records, aggregate, dataset, measures) in a value, with its path. */
function dataBindingsIn(value: unknown, path: string, out: Array<{ binding: Obj; path: string }> = [], depth = 0): Array<{ binding: Obj; path: string }> {
    if (depth > 8 || value === null || typeof value !== 'object') return out;
    if (Array.isArray(value)) {
        value.forEach((v, i) => dataBindingsIn(v, `${path}[${i}]`, out, depth + 1));
        return out;
    }
    const obj = value as Obj;
    if (typeof obj.kind === 'string' && DATA_KINDS.has(obj.kind)) {
        out.push({ binding: obj, path });
        return out;
    }
    for (const [k, v] of Object.entries(obj)) dataBindingsIn(v, `${path}.${k}`, out, depth + 1);
    return out;
}

/** Whether `binding` reads a raw table; pushes the finding when it does. */
function rawTableRead(name: string, binding: Obj, path: string, dataModel: unknown, ctx: CodeCheckCtx): boolean {
    const table = tableOf(dataModel, binding.tableId);
    if (!table || table.layer !== 'raw') return false;
    ctx.pushE(finding('code_component.raw_table', path, `The prop "${name}" binds the raw table ${JSON.stringify(binding.tableId)}; code never reads a raw table.`, 'Bind a model table or an app table.'));
    return true;
}

function checkBinding(name: string, decl: Obj, value: unknown, path: string, ctx: CodeCheckCtx & Obj & { dataModel: unknown; validateBinding: ValidateBinding }): void {
    const { dataModel } = ctx;
    if (!isObject(value) || typeof value.kind !== 'string') {
        ctx.pushE(finding('code_component.binding_kind', path, `The prop "${name}" is a binding; its value is not one.`, 'Bind it: { kind: "records", tableId: "<table>" }.'));
        return;
    }
    const kinds = Array.isArray(decl.bindingKinds) ? decl.bindingKinds : ['records'];
    if (!kinds.includes(value.kind)) {
        ctx.pushE(finding('code_component.binding_kind', path, `The prop "${name}" takes a ${kinds.join(' or ')} binding, not ${value.kind}.`, `Bind it with kind ${kinds[0]}.`));
        return;
    }
    ctx.validateBinding(name, value, path, ctx);
    if (rawTableRead(name, value, path, dataModel, ctx)) return;
    const table = tableOf(dataModel, value.tableId);
    const shape = isObject(decl.shape) ? decl.shape : {};
    // A table that does not fit (the model changed under a placed component, or a pick by hand):
    // a human save keeps the draft (a warning, as for a data reference); the builder and the
    // publication need it to fit.
    const mismatch = (message: string, hint: string): void => {
        const f = finding('code_component.shape_mismatch', path, message, hint);
        if (ctx.dataRefsAsWarnings) ctx.pushW({ ...f, severity: 'warning' });
        else ctx.pushE(f);
    };
    if (typeof shape.table === 'string' && value.tableId !== shape.table) {
        mismatch(`The prop "${name}" is declared on the table ${JSON.stringify(shape.table)}; this instance binds ${JSON.stringify(value.tableId)}.`, `Bind ${shape.table}, or change the declared shape with app_code_component.`);
        return;
    }
    if (isObject(shape.fields) && dataModel !== undefined) {
        if (!table) {
            mismatch(`The prop "${name}" binds ${JSON.stringify(value.tableId)}, which the data model does not have.`, 'Bind a table of the app.');
            return;
        }
        const miss = fieldsMiss(table, shape.fields);
        if (miss) mismatch(`The table ${JSON.stringify(value.tableId)} ${miss}, which the prop "${name}" declares.`, 'Bind a table with those fields, or change the declared shape.');
    }
}

/**
 * A value under a prop that is not a binding: it holds no data binding (the host would resolve
 * one and hand its rows to the code past the shape and raw checks), and an enum value is one of
 * the declared values.
 */
function checkPlainValue(name: string, decl: Obj, value: unknown, path: string, ctx: CodeCheckCtx & { dataModel: unknown }): void {
    for (const found of dataBindingsIn(value, path)) {
        ctx.pushE(finding('code_component.binding_kind', found.path, `The prop "${name}" is a ${String(decl.type)} prop; it cannot hold a ${String(found.binding.kind)} binding.`, 'Declare a binding prop with a shape for data, or set a plain value.'));
        rawTableRead(name, found.binding, found.path, ctx.dataModel, ctx);
    }
    // A fixed value is stored plain or as { kind: 'static', value } (the inspector writes that).
    const fixed = isObject(value) && value.kind === 'static' ? value.value : value;
    const allowed = Array.isArray(decl.values) ? decl.values : [];
    if (decl.type === 'enum' && fixed !== null && typeof fixed !== 'object' && !allowed.includes(fixed)) {
        ctx.pushE(finding('code_component.enum_value', path, `The prop "${name}" is one of ${allowed.map((v) => JSON.stringify(v)).join(', ')}, not ${JSON.stringify(fixed)}.`, `Use one of: ${allowed.join(', ')}.`));
    }
}

function checkValues(decl: Obj, props: Obj, path: string, dataModel: unknown, ctx: CodeCheckCtx & Obj & { validateBinding: ValidateBinding }): void {
    const declared = isObject(decl.props) ? decl.props : {};
    const values = isObject(props.values) ? props.values : {};
    for (const [name, value] of Object.entries(values)) {
        const d = declared[name];
        const where = `${path}.values.${name}`;
        if (!isObject(d)) {
            ctx.pushE(finding('code_component.value_unknown', where, `The component does not declare a prop "${name}".`, `Declared: ${Object.keys(declared).join(', ') || 'none'}. Remove the value, or move it to a declared prop with app_code_component { name, renameProp: { from: "${name}", to: "<prop>" } }.`));
            continue;
        }
        if (d.type === 'binding') {
            checkBinding(name, d, value, where, { ...ctx, dataModel });
            continue;
        }
        checkPlainValue(name, d, value, where, { ...ctx, dataModel });
    }
    for (const [name, d] of Object.entries(declared)) {
        if (isObject(d) && d.required === true && d.default === undefined && values[name] === undefined) {
            // A component just placed has no value yet: a human save keeps the draft (a warning, as
            // for a data reference), the builder and the publication need it filled.
            const missing = finding('code_component.required_missing', `${path}.values.${name}`, `The prop "${name}" is required and has no value here.`, 'Set it in the inspector or with app_update_component.');
            if (ctx.dataRefsAsWarnings) ctx.pushW({ ...missing, severity: 'warning' });
            else ctx.pushE(missing);
        }
    }
}

function checkNamed(kind: 'events' | 'vars' | 'targets', decl: Obj, props: Obj, path: string, ctx: CodeCheckCtx): void {
    const declared = isObject(decl[kind]) ? decl[kind] as Obj : {};
    const wired = isObject(props[kind]) ? props[kind] as Obj : {};
    for (const [name, ref] of Object.entries(wired)) {
        const where = `${path}.${kind}.${name}`;
        if (!Object.hasOwn(declared, name)) {
            const code = kind === 'events' ? 'code_component.event_undeclared' : 'code_component.value_unknown';
            ctx.pushE(finding(code, where, `The component declares no ${kind === 'events' ? 'event' : kind === 'vars' ? 'variable' : 'target'} "${name}".`, `Declared: ${Object.keys(declared).join(', ') || 'none'}.`));
            continue;
        }
        if (ref !== null) checkRef(kind, name, ref, where, ctx);
    }
}

/** The action, screen or variable one wired name refers to. */
function checkRef(kind: 'events' | 'vars' | 'targets', name: string, ref: unknown, where: string, ctx: CodeCheckCtx): void {
    if (kind === 'events' && !(typeof ref === 'string' && ctx.actionIds.has(ref))) {
        ctx.pushE(finding('event.action_unresolved', where, `The event "${name}" references unknown action ${JSON.stringify(ref)}.`, 'Wire an action of the app, or set it to null.'));
    }
    if (kind === 'targets' && !(typeof ref === 'string' && ctx.screenIds.has(ref))) {
        ctx.pushE(finding('code_component.value_unknown', where, `The target "${name}" names unknown screen ${JSON.stringify(ref)}.`, 'Use the id of a screen of the app.'));
    }
    if (kind === 'vars' && typeof ref !== 'string') {
        ctx.pushE(finding('code_component.value_unknown', where, `The variable "${name}" must name an app variable.`, 'Use the name of a declared variable.'));
    }
}

/** The ids of the screens a public page shows (its entry screen and publicAccess.screenIds), or an empty set. */
function publicScreens(def: Obj): Set<string> {
    const pa = isObject(def.publicAccess) ? def.publicAccess : {};
    const ids = Array.isArray(pa.screenIds) ? pa.screenIds.filter((s): s is string => typeof s === 'string') : [];
    if (typeof pa.entryScreenId === 'string') ids.push(pa.entryScreenId);
    return new Set(ids);
}

function nodesByScreen(def: Obj): Array<{ screenId: string; path: string; node: Obj; props: Obj }> {
    const out: Array<{ screenId: string; path: string; node: Obj; props: Obj }> = [];
    (Array.isArray(def.screens) ? def.screens : []).forEach((screen, si) => {
        if (!isObject(screen)) return;
        for (const { node, props } of codeComponentNodes({ screens: [screen] })) {
            out.push({ screenId: String(screen.id || ''), path: `screens[${si}]#${String(node.id || '')}`, node, props });
        }
    });
    return out;
}

/** Every finding about the code components of `def`. `dataModel` is undefined when the caller has none. */
export function checkCodeComponents(def: Obj, dataModel: unknown, ctx: CodeCheckCtx & Obj, validateBinding: ValidateBinding): void {
    const placed = nodesByScreen(def);
    const pub = publicScreens(def);
    const bindingCheck = (name: string, decl: Obj, value: unknown, path: string): void => checkBinding(name, decl, value, path, { ...ctx, dataModel, validateBinding });
    for (const { screenId, path, props } of placed) {
        const decl = componentDecl(def, props.component);
        if (!decl) {
            ctx.pushE(finding('code_component.unknown', `${path}.component`, `No code component ${JSON.stringify(props.component)} is declared.`, `Declare it with app_code_component, or use one of: ${isObject(def.codeComponents) ? Object.keys(def.codeComponents).join(', ') : 'none'}.`));
            continue;
        }
        checkValues(decl, props, path, dataModel, { ...ctx, validateBinding });
        checkNamed('events', decl, props, path, ctx);
        checkNamed('vars', decl, props, path, ctx);
        checkNamed('targets', decl, props, path, ctx);
        checkQueries(decl, props, path, ctx, bindingCheck);
        checkResultShapes(def, decl, props, path, ctx);
        if (pub.has(screenId) && decl.public !== true) {
            ctx.pushE(finding('code_component.public_screen', path, `The component ${String(props.component)} is not public, and this screen is on a public page.`, 'Move it to a screen behind sign-in, or declare it public (a public component gets props only).'));
        }
        if (pub.has(screenId)) checkPublicInstance(def, props, path, ctx);
    }
    for (const [name, decl] of Object.entries(isObject(def.codeComponents) ? def.codeComponents : {})) {
        if (isObject(decl)) checkPublicDeclaration(name, decl, ctx);
    }
    checkCodeBuild(def, ctx);
}

/** The code pin against the declared components: a warning when they are declared without a build, or the build is for other schemas. */
export function checkCodeBuild(def: Obj, ctx: Pick<CodeCheckCtx, 'pushW'>): void {
    const declaredAny = isObject(def.codeComponents) && Object.keys(def.codeComponents).length > 0;
    if (!declaredAny) return;
    const code = isObject(def.code) ? def.code : null;
    if (!code || typeof code.build !== 'string') {
        ctx.pushW(finding('code.not_built', 'code', 'Code components are declared, but the app code has no build yet: they draw nothing.', 'Run app_code_build and fix what it reports.', 'warning'));
        return;
    }
    if (code.schema !== schemaHash(def.codeComponents)) {
        ctx.pushW(finding('code.build_stale', 'code.build', 'The component schemas changed after the last build: the build no longer matches them.', 'Run app_code_build.', 'warning'));
    }
}
