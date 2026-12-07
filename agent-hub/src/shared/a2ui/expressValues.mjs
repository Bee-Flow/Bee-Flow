// @typecheck strict
/**
 * A2UI Express: the values inside a component, compiled to v1.0 JSON.
 *
 *   "text" 12 true null       literals                $/a/b  $item  $   {"@path": "/a/b"} / "item" / ""
 *   [a, b]  {k: v}            lists and maps (map keys kept as written)
 *   fn(a, b=c)                {"@call": "fn", "args": {...}}: positional arguments in the catalogue's argument order
 *   @index(1)                 the system function, the same way
 *   Event("name", {..}, userMessage=..)   an action that reaches the AI      openUrl("...") in an action slot
 *   ?check(args, "message")   a check rule on an input's own value
 *   name                      a variable holding a value is substituted where it is named
 *
 * Every function throws ExpressError at the position of the node it cannot compile; compileA2uiExpress collects
 * one error per statement. A budget on the nodes compiled keeps a variable used inside itself many times over
 * from growing the output without bound.
 */

import { BASIC_FUNCTIONS } from './catalog.mjs';
import { ExpressError } from './expressLex.mjs';
import { hasOwn, isUnsafeKey } from './util.mjs';

/** @typedef {import('./expressParse.mjs').ExprNode} ExprNode */
/** @typedef {import('./expressParse.mjs').ArgNode} ArgNode */
/** @typedef {import('./catalog.mjs').A2uiCatalog} A2uiCatalog */
/** @typedef {import('./catalog.mjs').A2uiFunctionSpec} A2uiFunctionSpec */
/** @typedef {import('./index.mjs').A2uiComponent} A2uiComponent */
/** @typedef {{ name: string, node: ExprNode, component: boolean, id: string }} VarDef */

/** The default message of a check written without one. */
const CHECK_MESSAGES = /** @type {Record<string, string>} */ ({
    required: 'This field is required.', email: 'Enter a valid e-mail address.', regex: 'This value does not have the right format.',
    length: 'This value has the wrong length.', numeric: 'This number is out of range.',
});
const STRING_ARGS = ['value', 'string', 'pattern', 'url'];
const MAX_NODES = 20000;

/** What one surface's statements compile with. */
export class ScopeContext {
    /**
     * @param {A2uiCatalog} catalog
     * @param {Map<string, VarDef>} vars
     * @param {Set<string>} existing  component ids the surface already has (an update)
     */
    constructor(catalog, vars, existing) {
        this.catalog = catalog;
        this.vars = vars;
        this.existing = existing;
        /** @type {A2uiComponent[]} */
        this.components = [];
        /** @type {Array<{ line: number, col: number }>} */
        this.positions = [];
        this.nodes = 0;
    }

    /** @param {{ line: number, col: number }} pos */
    tick(pos) {
        if (++this.nodes > MAX_NODES) throw new ExpressError(pos.line, pos.col, 'The interface is too large once its variables are filled in; send a smaller one.');
    }
}

/**
 * A node with the variables that hold values substituted (a variable holding a component stays a variable).
 * @param {ExprNode} node
 * @param {ScopeContext} ctx
 * @returns {ExprNode}
 */
export function deref(node, ctx) {
    let current = node;
    const seen = new Set();
    while (current.type === 'var') {
        const def = ctx.vars.get(current.name);
        if (!def || def.component) return current;
        if (seen.has(current.name)) throw new ExpressError(node.line, node.col, `The variable ${current.name} refers to itself.`);
        seen.add(current.name);
        current = def.node;
    }
    return current;
}

/**
 * A value: literal, binding, list, map or function call.
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 * @returns {unknown}
 */
export function compileValue(raw, ctx) {
    ctx.tick(raw);
    const node = deref(raw, ctx);
    switch (node.type) {
        case 'lit': return node.value;
        case 'path': return { '@path': node.path };
        case 'array': return node.items.map((item) => compileValue(item, ctx));
        case 'map': return compileMap(node, ctx, (v) => compileValue(v, ctx));
        case 'call': return compileCallValue(node, ctx);
        case 'var': throw new ExpressError(node.line, node.col, ctx.vars.has(node.name)
            ? `${node.name} is a component; a component goes in a child slot (child, children, trigger, content).`
            : `${node.name} is not defined; assign it first (${node.name} = ...), or write a "string".`);
        case 'skip': throw new ExpressError(node.line, node.col, '_ only skips an optional argument of a call.');
        default: throw new ExpressError(node.line, node.col, `?${node.name} is a check; checks go in the last argument of an input: [?${node.name}].`);
    }
}

/**
 * @param {Extract<ExprNode, { type: 'map' }>} node
 * @param {ScopeContext} ctx
 * @param {(value: ExprNode) => unknown} each
 */
function compileMap(node, ctx, each) {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const { key, value } of node.entries) {
        if (isUnsafeKey(key)) throw new ExpressError(node.line, node.col, `The key "${key}" is not allowed.`);
        if (hasOwn(out, key)) throw new ExpressError(node.line, node.col, `The key "${key}" appears twice in this map.`);
        Object.defineProperty(out, key, { value: each(value), enumerable: true, writable: true, configurable: true });
    }
    return out;
}

/**
 * @param {Extract<ExprNode, { type: 'call' }>} node
 * @param {ScopeContext} ctx
 */
function compileCallValue(node, ctx) {
    if (node.name === 'Event') throw new ExpressError(node.line, node.col, 'Event(...) is an action; it goes in a Button\'s action.');
    if (node.name === '_template') throw new ExpressError(node.line, node.col, '_template(...) goes in a children slot: Column(_template($/items, row)).');
    if (hasOwn(ctx.catalog.components, node.name)) {
        throw new ExpressError(node.line, node.col, `${node.name}(...) is a component; it goes in a child slot (child, children, trigger, content).`);
    }
    return compileCall(node, ctx);
}

/**
 * A function call: {"@call": name, "args": {...}}.
 * @param {Extract<ExprNode, { type: 'call' | 'check' }>} node
 * @param {ScopeContext} ctx
 * @param {{ implicit?: unknown }} [opts]  a check: the input's own value, used when the call does not name one
 * @returns {{ call: Record<string, unknown>, message: string | null }}
 */
function buildCall(node, ctx, opts) {
    const name = node.name;
    const spec = hasOwn(BASIC_FUNCTIONS, name) ? BASIC_FUNCTIONS[name] : null;
    if (!spec) {
        const list = Object.keys(BASIC_FUNCTIONS).join(', ');
        throw new ExpressError(node.line, node.col, `Unknown function ${name}; the functions are ${list}${hasOwn(ctx.catalog.components, name) ? '' : ', and the components of the catalogue'}.`);
    }
    const argNames = Object.keys(spec.args);
    const positional = node.args.filter((a) => a.name === null);
    /** @type {Record<string, unknown>} */
    const args = {};
    let message = null;
    let slots = argNames;
    if (opts && hasOwn(spec.args, 'value') && !namesValue(node, positional, ctx)) {
        if (opts.implicit === undefined) throw new ExpressError(node.line, node.col, `?${name} has no value to check here; name it: ?${name}($/path).`);
        args.value = opts.implicit;
        slots = argNames.filter((a) => a !== 'value');
    }
    if (opts) message = takeMessage(positional, slots, spec, ctx);
    positional.forEach((arg, i) => {
        if (i >= slots.length) throw new ExpressError(arg.line, arg.col, `${name} takes ${slots.length} argument${slots.length === 1 ? '' : 's'} here: ${name}(${slots.join(', ')}).`);
        if (arg.value.type !== 'skip') args[slots[i]] = compileValue(arg.value, ctx);
    });
    message = keywordArgs(node, spec, args, ctx, !!opts) ?? message;
    /** @type {Record<string, unknown>} */
    const call = { '@call': name };
    if (Object.keys(args).length) call.args = args;
    return { call, message };
}

/**
 * The named arguments of a call into `args`; a check's `message=` is returned.
 * @param {Extract<ExprNode, { type: 'call' | 'check' }>} node
 * @param {A2uiFunctionSpec} spec
 * @param {Record<string, unknown>} args
 * @param {ScopeContext} ctx
 * @param {boolean} isCheck
 * @returns {string | null}
 */
function keywordArgs(node, spec, args, ctx, isCheck) {
    let message = null;
    for (const arg of node.args.filter((a) => a.name !== null)) {
        const key = /** @type {string} */ (arg.name);
        if (isCheck && key === 'message') {
            message = messageOf(arg.value, ctx);
        } else if (key === 'catalogId' && !spec.system && compileValue(arg.value, ctx) === ctx.catalog.id) {
            continue;
        } else if (!hasOwn(spec.args, key)) {
            throw new ExpressError(arg.line, arg.col, `${node.name} has no argument ${key}; its arguments: ${Object.keys(spec.args).join(', ') || 'none'}.`);
        } else if (hasOwn(args, key)) {
            throw new ExpressError(arg.line, arg.col, `${node.name} gets ${key} twice.`);
        } else {
            args[key] = compileValue(arg.value, ctx);
        }
    }
    return message;
}

/**
 * Whether a check names the value it checks: its first positional argument is not a literal.
 * @param {Extract<ExprNode, { type: 'call' | 'check' }>} node
 * @param {ArgNode[]} positional
 * @param {ScopeContext} ctx
 */
function namesValue(node, positional, ctx) {
    if (node.args.some((a) => a.name === 'value')) return true;
    if (!positional.length) return false;
    const first = deref(positional[0].value, ctx);
    return first.type === 'path' || first.type === 'call';
}

/**
 * A check's message written as its last positional argument: a string literal with no slot left for it, or whose
 * slot does not take text. Removed from `positional`.
 * @param {ArgNode[]} positional
 * @param {string[]} slots
 * @param {A2uiFunctionSpec} spec
 * @param {ScopeContext} ctx
 */
function takeMessage(positional, slots, spec, ctx) {
    const last = positional[positional.length - 1];
    if (!last) return null;
    const node = deref(last.value, ctx);
    if (node.type !== 'lit' || typeof node.value !== 'string') return null;
    const slot = slots[positional.length - 1];
    if (slot !== undefined && STRING_ARGS.includes(spec.args[slot].kind)) return null;
    positional.pop();
    return node.value;
}

/**
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 */
function messageOf(raw, ctx) {
    const node = deref(raw, ctx);
    if (node.type !== 'lit' || typeof node.value !== 'string') throw new ExpressError(raw.line, raw.col, 'A check message is a "string".');
    return node.value;
}

/**
 * @param {Extract<ExprNode, { type: 'call' }>} node
 * @param {ScopeContext} ctx
 */
export function compileCall(node, ctx) {
    return buildCall(node, ctx).call;
}

/**
 * The @checks of an input: each ?check against the input's own value unless it names one.
 * @param {ExprNode[]} nodes
 * @param {unknown} implicit  the input's compiled `value`, or undefined
 * @param {ScopeContext} ctx
 */
export function compileChecks(nodes, implicit, ctx) {
    return nodes.map((raw) => {
        ctx.tick(raw);
        const node = deref(raw, ctx);
        if (node.type !== 'check') throw new ExpressError(raw.line, raw.col, 'A checks list holds checks only, such as [?required, ?email].');
        const { call, message } = buildCall(node, ctx, { implicit });
        return { condition: call, message: message ?? CHECK_MESSAGES[node.name] ?? 'Check this value.' };
    });
}

/**
 * An action slot: Event(name, context?, userMessage=) or a function call (openUrl).
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 */
export function compileAction(raw, ctx) {
    ctx.tick(raw);
    const node = deref(raw, ctx);
    if (node.type !== 'call' || hasOwn(ctx.catalog.components, node.name)) {
        throw new ExpressError(raw.line, raw.col, 'An action is Event("name", {key: $/path}) or openUrl("https://...").');
    }
    if (node.name !== 'Event') return { functionCall: compileCall(node, ctx) };
    /** @type {Record<string, unknown>} */
    const event = {};
    const positional = node.args.filter((a) => a.name === null);
    if (positional.length > 2) throw new ExpressError(positional[2].line, positional[2].col, 'Event takes a name and a context map: Event("name", {key: $/path}).');
    const given = /** @type {Array<[string, ExprNode, { line: number, col: number }]>} */ (
        positional.map((a, i) => [i === 0 ? 'name' : 'context', a.value, a]));
    for (const a of node.args.filter((x) => x.name !== null)) given.push([/** @type {string} */ (a.name), a.value, a]);
    for (const [key, value, pos] of given) {
        if (!['name', 'context', 'userMessage'].includes(key)) throw new ExpressError(pos.line, pos.col, `Event has no argument ${key}; it takes name, context and userMessage.`);
        if (hasOwn(event, key)) throw new ExpressError(pos.line, pos.col, `Event gets ${key} twice.`);
        event[key] = eventPart(key, value, ctx);
    }
    if (!hasOwn(event, 'name')) throw new ExpressError(node.line, node.col, 'Event needs a name: Event("save").');
    return { event };
}

/**
 * @param {string} key
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 */
function eventPart(key, raw, ctx) {
    const node = deref(raw, ctx);
    if (key === 'name' && (node.type !== 'lit' || typeof node.value !== 'string')) throw new ExpressError(raw.line, raw.col, 'An event name is a "string", such as Event("save").');
    if (key === 'context' && node.type !== 'map') throw new ExpressError(raw.line, raw.col, 'An event context is a map: {key: $/path}.');
    if (key === 'userMessage' && !(node.type === 'path' || node.type === 'call' || (node.type === 'lit' && typeof node.value === 'string'))) {
        throw new ExpressError(raw.line, raw.col, 'userMessage is a "string", a $/path or a function call.');
    }
    return compileValue(node, ctx);
}

/**
 * A data model value: literals, lists and maps only.
 * @param {ExprNode} raw
 * @param {ScopeContext} ctx
 * @returns {unknown}
 */
export function compileData(raw, ctx) {
    ctx.tick(raw);
    const node = deref(raw, ctx);
    if (node.type === 'lit') return node.value;
    if (node.type === 'array') return node.items.map((item) => compileData(item, ctx));
    if (node.type === 'map') return compileMap(node, ctx, (v) => compileData(v, ctx));
    throw new ExpressError(raw.line, raw.col, 'The data model holds plain data: "text", numbers, true/false/null, [lists] and {maps}; bind to it with $/path in a component instead.');
}
