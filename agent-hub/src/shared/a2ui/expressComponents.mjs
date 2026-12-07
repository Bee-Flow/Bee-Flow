// @typecheck strict
/**
 * A2UI Express: a component call compiled to a flat v1.0 component, its children hoisted out.
 *
 * Arguments map to the catalogue's properties: positional ones in property order (weight comes last, after the
 * component's own properties), named ones by name; `_` skips one. Besides the properties a call takes `id=` (the
 * component id when it should differ from the variable name), `checks=` (@checks) and `accessibility=`
 * (@accessibility). Two rules of the reference compiler are kept: a ?check or a list of them given positionally is
 * the component's checks wherever it stands, and a number given as the last positional argument where an optional
 * enum would go is the weight.
 *
 * A child slot (child, children, trigger, content, a tab's child) takes a component variable, an inline call (it
 * gets the id `<parent>_<property>`, `_<n>` counted from 1 inside a list, and is listed after its parent), a
 * `_template($/items, row)` in children, or a string. A string names a component defined in the text or already
 * on the surface; any other string becomes a Text with that text (`Button("Save", ...)` reads as intended).
 */

import { ExpressError } from './expressLex.mjs';
import { compileAction, compileChecks, compileValue, deref } from './expressValues.mjs';
import { hasOwn, isA2uiIdentifier } from './util.mjs';

/** @typedef {import('./expressParse.mjs').ExprNode} ExprNode */
/** @typedef {import('./expressParse.mjs').ArgNode} ArgNode */
/** @typedef {import('./expressValues.mjs').ScopeContext} ScopeContext */
/** @typedef {import('./catalog.mjs').A2uiComponentSpec} A2uiComponentSpec */
/** @typedef {import('./catalog.mjs').A2uiPropSpec} A2uiPropSpec */
/** @typedef {Extract<ExprNode, { type: 'call' }>} CallNode */

const CHILD_KINDS = ['componentId', 'childList', 'tabs'];

/**
 * Compiles one component call into ctx.components (the parent before its hoisted children). Returns its id.
 * @param {CallNode} node
 * @param {string} id
 * @param {ScopeContext} ctx
 * @returns {string}
 */
export function compileComponent(node, id, ctx) {
    ctx.tick(node);
    const spec = ctx.catalog.components[node.name];
    const finalId = explicitId(node, ctx) ?? id;
    /** @type {import('./index.mjs').A2uiComponent} */
    const comp = { id: finalId, component: node.name };
    ctx.components.push(comp);
    ctx.positions.push({ line: node.line, col: node.col });
    const { props, checks } = assignArgs(node, spec, ctx);
    const order = Object.keys(spec.props);
    props.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
    for (const [prop, value] of props) {
        if (prop === 'accessibility') comp['@accessibility'] = compileValue(value, ctx);
        else comp[prop] = compileProp(spec.props[prop], value, `${finalId}_${prop}`, ctx);
    }
    if (checks) {
        if (!spec.checkable) throw new ExpressError(checks[0].line, checks[0].col, `${node.name} takes no checks; only inputs and Buttons do.`);
        comp['@checks'] = compileChecks(checks, hasOwn(comp, 'value') ? comp.value : undefined, ctx);
    }
    return finalId;
}

/**
 * @param {CallNode} node
 * @param {ScopeContext} ctx
 * @returns {string | null}
 */
function explicitId(node, ctx) {
    const arg = node.args.find((a) => a.name === 'id');
    if (!arg) return null;
    const value = deref(arg.value, ctx);
    if (value.type !== 'lit' || !isA2uiIdentifier(value.value)) throw new ExpressError(arg.line, arg.col, 'id= is a "string" made of letters, digits and _.');
    return value.value;
}

/**
 * Which argument fills which property, and the checks.
 * @param {CallNode} node
 * @param {A2uiComponentSpec} spec
 * @param {ScopeContext} ctx
 * @returns {{ props: Array<[string, ExprNode]>, checks: ExprNode[] | null }}
 */
function assignArgs(node, spec, ctx) {
    const order = Object.keys(spec.props);
    /** @type {Map<string, ExprNode>} */
    const props = new Map();
    /** @type {ExprNode[] | null} */
    let checks = null;
    /** @type {ArgNode[]} */
    const positional = [];
    for (const arg of node.args) {
        const list = checkList(arg.value, ctx);
        if (list && (arg.name === null || arg.name === 'checks')) {
            if (checks) throw new ExpressError(arg.line, arg.col, `${node.name} gets checks twice.`);
            checks = list;
        } else if (arg.name === null) {
            positional.push(arg);
        } else if (arg.name !== 'id' && !(arg.name === 'catalogId' && compileValue(arg.value, ctx) === ctx.catalog.id)) {
            if (arg.name !== 'accessibility' && !hasOwn(spec.props, arg.name)) {
                throw new ExpressError(arg.line, arg.col, `${node.name} has no property ${arg.name}; it takes ${signature(node.name, order)}.`);
            }
            setOnce(props, arg.name, arg, node.name);
        }
    }
    positional.forEach((arg, i) => {
        const prop = positionalProp(i, positional, spec, props, ctx);
        if (!prop) throw new ExpressError(arg.line, arg.col, `${node.name} takes at most ${order.length} arguments: ${signature(node.name, order)}.`);
        if (arg.value.type !== 'skip') setOnce(props, prop, arg, node.name);
    });
    return { props: [...props], checks };
}

/**
 * The property positional argument `i` fills; a number at an optional enum's place in last position is the weight.
 * @param {number} i
 * @param {ArgNode[]} positional
 * @param {A2uiComponentSpec} spec
 * @param {Map<string, ExprNode>} named
 * @param {ScopeContext} ctx
 */
function positionalProp(i, positional, spec, named, ctx) {
    const prop = Object.keys(spec.props)[i];
    if (prop === undefined || i !== positional.length - 1 || prop === 'weight') return prop;
    const value = deref(positional[i].value, ctx);
    const slot = spec.props[prop];
    const numberIntoEnum = value.type === 'lit' && typeof value.value === 'number' && slot.kind === 'enum' && !slot.required;
    return numberIntoEnum && hasOwn(spec.props, 'weight') && !named.has('weight') ? 'weight' : prop;
}

/**
 * @param {Map<string, ExprNode>} props
 * @param {string} prop
 * @param {ArgNode} arg
 * @param {string} component
 */
function setOnce(props, prop, arg, component) {
    if (props.has(prop)) throw new ExpressError(arg.line, arg.col, `${component} gets ${prop} twice (by position and by name).`);
    props.set(prop, arg.value);
}

/**
 * @param {string} name
 * @param {string[]} order
 */
function signature(name, order) {
    return `${name}(${order.join(', ')})`;
}

/**
 * The checks an argument holds: a ?check, or a non-empty list of only checks; else null.
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 * @returns {ExprNode[] | null}
 */
function checkList(raw, ctx) {
    const node = deref(raw, ctx);
    if (node.type === 'check') return [node];
    if (node.type !== 'array' || !node.items.length) return null;
    return node.items.every((item) => deref(item, ctx).type === 'check') ? node.items : null;
}

/**
 * @param {A2uiPropSpec} spec
 * @param {ExprNode} value
 * @param {string} hoistId
 * @param {ScopeContext} ctx
 */
function compileProp(spec, value, hoistId, ctx) {
    if (spec.kind === 'action') return compileAction(value, ctx);
    if (!CHILD_KINDS.includes(spec.kind)) return compileValue(value, ctx);
    if (spec.kind === 'componentId') return childRef(value, hoistId, ctx);
    const node = deref(value, ctx);
    if (spec.kind === 'tabs') return compileTabs(node, hoistId, ctx);
    if (node.type === 'array') return node.items.map((item, i) => childRef(item, `${hoistId}_${i + 1}`, ctx));
    if (node.type === 'call' && node.name === '_template') return compileTemplate(node, hoistId, ctx);
    throw new ExpressError(value.line, value.col, 'children is a list [a, b] or _template($/items, row).');
}

/**
 * @param {CallNode} node
 * @param {string} hoistId
 * @param {ScopeContext} ctx
 */
function compileTemplate(node, hoistId, ctx) {
    const [path, item] = node.args;
    const pathNode = path ? deref(path.value, ctx) : null;
    if (!pathNode || pathNode.type !== 'path' || !item || node.args.length !== 2) {
        throw new ExpressError(node.line, node.col, '_template takes a list path and the component drawn for each item: _template($/items, row).');
    }
    return { componentId: childRef(item.value, hoistId, ctx), path: pathNode.path };
}

/**
 * @param {ExprNode} node
 * @param {string} hoistId
 * @param {ScopeContext} ctx
 */
function compileTabs(node, hoistId, ctx) {
    if (node.type !== 'array') throw new ExpressError(node.line, node.col, 'tabs is a list of {title: "...", child: component}.');
    return node.items.map((raw, i) => {
        const tab = deref(raw, ctx);
        if (tab.type !== 'map') throw new ExpressError(raw.line, raw.col, 'A tab is {title: "...", child: component}.');
        /** @type {Record<string, unknown>} */
        const out = {};
        for (const { key, value } of tab.entries) {
            if (key === 'child') out.child = childRef(value, `${hoistId}_${i + 1}`, ctx);
            else if (key === 'title') out.title = compileValue(value, ctx);
            else throw new ExpressError(value.line, value.col, `A tab has a title and a child, not ${key}.`);
        }
        return out;
    });
}

/**
 * A child slot's component id: a variable, an inline call (hoisted as `hoistId`) or a string.
 * @param {ExprNode} raw
 * @param {string} hoistId
 * @param {ScopeContext} ctx
 * @returns {string}
 */
export function childRef(raw, hoistId, ctx) {
    const node = deref(raw, ctx);
    if (node.type === 'var') {
        const def = ctx.vars.get(node.name);
        if (def) return def.id;
        if (ctx.existing.has(node.name)) return node.name;
        throw new ExpressError(node.line, node.col, `${node.name} is not defined; declare it (${node.name} = Text("...")) or write the component inline.`);
    }
    if (node.type === 'call' && hasOwn(ctx.catalog.components, node.name)) return compileComponent(node, hoistId, ctx);
    if (node.type === 'lit' && typeof node.value === 'string') {
        const named = [...ctx.vars.values()].find((d) => d.component && d.id === node.value);
        if (named || ctx.existing.has(node.value)) return node.value;
        const text = /** @type {CallNode} */ ({ type: 'call', name: 'Text', system: false, args: [{ name: null, value: node, line: node.line, col: node.col }], line: node.line, col: node.col });
        return compileComponent(text, hoistId, ctx);
    }
    const what = node.type === 'call' ? `${node.name}(...), which is not a component of this catalogue` : 'a value';
    throw new ExpressError(raw.line, raw.col, `Expected a component here (a name or Component(...)), found ${what}.`);
}
