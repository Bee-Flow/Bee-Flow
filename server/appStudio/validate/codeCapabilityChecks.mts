/**
 * App Studio validator: what a placed code component may reach besides its props (its queries,
 * variables, targets and the actions its events run), next to ./codeComponentChecks.mts, which
 * calls this for every placed instance.
 *
 *   code_component.query_kind           a query bound with another kind than its shape (records
 *                                       for { table } / { fields }, measures for { measures })
 *   code_component.query_param_unknown  a placeholder { param } the query does not declare
 *   code_component.query_key            a key the read of its kind does not take (`filters` on a
 *                                       records query, `filter` on a measures query): it would be
 *                                       dropped and the read would run without it
 *   code_component.query_value          anything but a literal or a placeholder inside a query: a
 *                                       query reads only what its code passes by name
 *   code_component.public_query         a component declared public that declares a query
 *   code_component.public_capability    a public component, or an instance on a public page, that
 *                                       has queries, variables or targets: public code gets props only
 *   code_component.public_outbound      on a public page, an event whose action sends data out of
 *                                       Bee Flow (codeReachPolicy.mts)
 *   code_component.result_shape_missing an event declared `returns: true` wired to an action without
 *                                       a resultShape: code reads only a result of a declared shape
 * The shape and raw-table rules of a binding prop hold for a query too (checkBinding).
 */

import { sameShape } from '../../shared/appDefinition/valueShape.mts';
import { codeComponentNodes, componentDecl } from '../code/codeComponents.mts';
import { outboundStepsOf } from '../codeReachPolicy.mts';
import { isObject, shapeKind } from '../code/codeComponents.mts';
import { MEASURES_QUERY_FOREIGN_KEYS, PARAM_SAMPLE, RECORDS_QUERY_KEYS } from '../code/queryPlaceholders.mts';

type Obj = Record<string, unknown>;
type Finding = { code: string; severity: string; path: string; message: string; hint: string };
export type CapabilityCtx = { pushE: (f: Finding) => void; pushW: (f: Finding) => void } & Obj;
/** The binding check of a binding prop (./codeComponentChecks.mts), handed in to keep one copy of it. */
export type CheckBinding = (name: string, decl: Obj, value: unknown, path: string) => void;

const finding = (code: string, path: string, message: string, hint: string): Finding => ({ code, severity: 'error', path, message, hint });

/** A `{ param }` object: the neutral value of its declared type, or null with a finding when it is not one. */
function placeholderSample(obj: Obj, params: Obj, path: string, ctx: CapabilityCtx): unknown {
    const name = obj.param;
    if (typeof name !== 'string' || !Object.hasOwn(params, name) || Object.keys(obj).length !== 1) {
        ctx.pushE(finding('code_component.query_param_unknown', path, `The placeholder ${JSON.stringify(name)} is not a parameter of this query.`, `Declared: ${Object.keys(params).join(', ') || 'none'}. A placeholder is { "param": "<name>" } and nothing else.`));
        return null;
    }
    return PARAM_SAMPLE[String(params[name])] ?? '';
}

/**
 * The query value with every placeholder replaced by a neutral value of its type, reporting a
 * placeholder the query does not declare and any value that is neither a literal nor a placeholder.
 */
function filled(value: unknown, params: Obj, path: string, ctx: CapabilityCtx, depth = 0): unknown {
    if (depth > 8 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v, i) => filled(v, params, `${path}[${i}]`, ctx, depth + 1));
    const obj = value as Obj;
    if (Object.hasOwn(obj, 'param')) return placeholderSample(obj, params, path, ctx);
    if (depth > 0 && typeof obj.kind === 'string' && obj.kind !== 'static') {
        ctx.pushE(finding('code_component.query_value', path, `A query holds literals and placeholders only, not a ${obj.kind} binding.`, 'Pass the value from the code as a declared parameter: { "param": "<name>" }.'));
        return null;
    }
    const out: Obj = {};
    for (const [k, v] of Object.entries(obj)) out[k] = filled(v, params, `${path}.${k}`, ctx, depth + 1);
    return out;
}

/** The names a measures binding's `by` groups on: a plain name, or the field / date of an entry. */
function byNames(by: unknown): string[] {
    return (Array.isArray(by) ? by : []).map((b) => (typeof b === 'string' ? b : isObject(b) ? String(b.field ?? b.date ?? b.key ?? '') : '')).filter(Boolean);
}

function checkMeasuresQuery(name: string, shape: Obj, value: Obj, path: string, ctx: CapabilityCtx): void {
    const have = new Set((Array.isArray(value.measures) ? value.measures : []).map(String));
    const groups = new Set(byNames(value.by));
    const missing = [...(Array.isArray(shape.measures) ? shape.measures : []).map(String).filter((m) => !have.has(m)), ...byNames(shape.by).filter((b) => !groups.has(b))];
    if (missing.length) {
        ctx.pushE(finding('code_component.shape_mismatch', path, `The query "${name}" is declared with ${missing.map((m) => JSON.stringify(m)).join(', ')}, which this instance does not ask for.`, 'Ask for every declared measure and grouping, or change the declared shape.'));
    }
}

/** A key the read of the query's kind does not take: the broker would drop it and read without it. */
function checkQueryKeys(name: string, kind: 'records' | 'measures', value: Obj, where: string, ctx: CapabilityCtx): void {
    const foreign = Object.keys(value).filter((k) => (kind === 'records' ? !RECORDS_QUERY_KEYS.includes(k) : MEASURES_QUERY_FOREIGN_KEYS.includes(k)));
    if (!foreign.length) return;
    const hint = kind === 'records' ? `A records query reads ${RECORDS_QUERY_KEYS.join(', ')} (its conditions go under "filter").` : 'A measures query reads measures, by, filters, sort and limit (its conditions go under "filters").';
    ctx.pushE(finding('code_component.query_key', where, `The query "${name}" sets ${foreign.map((k) => JSON.stringify(k)).join(', ')}, which a ${kind} query does not read: it would be dropped and the read would run without it.`, hint));
}

/** Every query an instance sets up, against the queries its component declares. */
export function checkQueries(decl: Obj, props: Obj, path: string, ctx: CapabilityCtx, checkBinding: CheckBinding): void {
    const declared = isObject(decl.queries) ? decl.queries : {};
    const queries = isObject(props.queries) ? props.queries : {};
    for (const [name, value] of Object.entries(queries)) {
        const where = `${path}.queries.${name}`;
        const d = declared[name];
        if (!isObject(d)) {
            ctx.pushE(finding('code_component.value_unknown', where, `The component declares no query "${name}".`, `Declared: ${Object.keys(declared).join(', ') || 'none'}.`));
            continue;
        }
        const shape = isObject(d.shape) ? d.shape : {};
        const kind = shapeKind(shape);
        if (!isObject(value) || value.kind !== kind) {
            ctx.pushE(finding('code_component.query_kind', where, `The query "${name}" reads ${kind}; this instance sets it up as ${isObject(value) ? String(value.kind) : 'no binding'}.`, kind === 'measures' ? 'Set it up as { "kind": "measures", "measures": [...], "by": [...] }.' : 'Set it up as { "kind": "records", "tableId": "<table>", "filter": [...] }.'));
            continue;
        }
        checkQueryKeys(name, kind, value, where, ctx);
        const concrete = filled(value, isObject(d.params) ? d.params : {}, where, ctx) as Obj;
        checkBinding(name, { type: 'binding', bindingKinds: [kind], shape }, concrete, where);
        if (kind === 'measures') checkMeasuresQuery(name, shape, value, where, ctx);
    }
}

const hasAny = (v: unknown): boolean => isObject(v) && Object.keys(v).length > 0;

/** A component declared public gets props only: no queries, variables or targets in its schema. */
export function checkPublicDeclaration(name: string, decl: Obj, ctx: CapabilityCtx): void {
    if (decl.public !== true) return;
    const path = `codeComponents.${name}`;
    if (hasAny(decl.queries)) {
        ctx.pushE(finding('code_component.public_query', `${path}.queries`, `The component ${name} is public and declares a query: anonymous visitors would read data through it.`, 'Remove its queries, or make it not public (a public component gets props only).'));
    }
    for (const key of ['vars', 'targets'] as const) {
        if (hasAny(decl[key])) ctx.pushE(finding('code_component.public_capability', `${path}.${key}`, `The component ${name} is public and declares ${key}: public code gets props only.`, `Remove its ${key}, or make it not public.`));
    }
}

/** An instance on a public page: props only, and no event that reaches an outbound step. */
export function checkPublicInstance(def: Obj, props: Obj, path: string, ctx: CapabilityCtx): void {
    for (const key of ['queries', 'vars', 'targets'] as const) {
        if (hasAny(props[key])) ctx.pushE(finding('code_component.public_capability', `${path}.${key}`, `This instance is on a public page and sets up ${key}: public code gets props only.`, `Remove its ${key}, or move it to a screen behind sign-in.`));
    }
    for (const [event, actionId] of Object.entries(isObject(props.events) ? props.events : {})) {
        if (typeof actionId !== 'string' || !actionId) continue;
        const outbound = outboundStepsOf(def, actionId);
        if (!outbound.length) continue;
        ctx.pushE(finding('code_component.public_outbound', `${path}.events.${event}`, `On a public page the event "${event}" runs the action "${actionId}", which sends data out of Bee Flow (${outbound.join(', ')}).`, 'Wire an action that stays inside Bee Flow, or move the component to a screen behind sign-in.'));
    }
}

function screenContracts(def: Obj, id: unknown) {
    const screen = Array.isArray(def.screens) && def.screens.find(s => isObject(s) && s.id === id);
    if (!screen) return [];
    return codeComponentNodes({ screens: [screen] }).map(({ props }) => componentDecl(def, props.component)?.routeParams).filter(isObject);
}

export function checkPorts(def: Obj, decl: Obj, props: Obj, path: string, ctx: CapabilityCtx): void {
    const targets = isObject(decl.targets) ? decl.targets : {};
    for (const [name, id] of Object.entries(isObject(props.targets) ? props.targets : {})) {
        const d = targets[name];
        if (!isObject(d) || !isObject(d.params) || !id) continue;
        const contracts = screenContracts(def, id);
        if (contracts.some(fields => !sameShape({ fields: d.params }, { fields }))) {
            ctx.pushE(finding('code_component.route_mismatch', `${path}.targets.${name}`, `The route parameters of "${name}" have changed.`, 'Match the declared destination parameters to the receiving screen.'));
        }
    }
    checkVariables(def, decl, props, path, ctx);
}

function checkVariables(def: Obj, decl: Obj, props: Obj, path: string, ctx: CapabilityCtx): void {
    const vars = isObject(decl.vars) ? decl.vars : {};
    for (const [name, ref] of Object.entries(isObject(props.vars) ? props.vars : {})) {
        const d = vars[name];
        if (!isObject(d) || !d.type || !ref) continue;
        const variable = Array.isArray(def.variables) && def.variables.find(v => isObject(v) && v.name === ref);
        const actual = variable && ({ text: 'string', yesno: 'boolean', date: 'date', number: 'number' } as Obj)[String(variable.type)];
        if (!variable || (actual !== d.type && d.type !== 'json')) {
            ctx.pushE(finding('code_component.var_mismatch', `${path}.vars.${name}`, `The variable of "${name}" is missing or has a different type.`, 'Connect a variable of the declared type.'));
        }
    }
}

/** An event whose result the code reads runs an action that declares the shape of that result. */
export function checkResultShapes(def: Obj, decl: Obj, props: Obj, path: string, ctx: CapabilityCtx): void {
    const events = isObject(decl.events) ? decl.events : {};
    const actions = isObject(def.actions) ? def.actions : {};
    for (const [event, actionId] of Object.entries(isObject(props.events) ? props.events : {})) {
        const d = events[event];
        if (!isObject(d) || typeof actionId !== 'string' || !Object.hasOwn(actions, actionId)) continue;
        const action = actions[actionId];
        if (!isObject(action)) continue;
        if (d.inputShape && !sameShape(d.inputShape, action.inputShape)) {
            ctx.pushE(finding('code_component.input_mismatch', `${path}.events.${event}`, `The inputs of "${event}" and "${actionId}" do not match.`, 'Declare the same inputShape on the event and the action.'));
        }
        if (d.returns !== true) continue;
        if (d.resultShape && !sameShape(d.resultShape, action.resultShape)) {
            ctx.pushE(finding('code_component.result_mismatch', `${path}.events.${event}`, `The return value of "${actionId}" changed.`, 'Update the result shape on the action or the component.'));
        }
        if (isObject(action.resultShape)) continue;
        ctx.pushE(finding('code_component.result_shape_missing', `${path}.events.${event}`, `The event "${event}" hands its action's result to the code, and the action "${actionId}" declares no resultShape.`, 'Give the action a resultShape ({ "fields": { "<name>": "string" } }) with app_set_action, or declare the event without returns.'));
    }
}
