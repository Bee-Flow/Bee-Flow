// @typecheck strict
/**
 * A2UI Express: compileA2uiExpress, the compact text form of A2UI (https://a2ui.org/concepts/inference-formats/,
 * the "Express" format; specification/proposals/express/a2ui_express.md and conformance/agent/express/compiler.yaml
 * in github.com/a2ui-project/a2ui at commit aaf3b14ece0688a1818bd968cf2991ed85899d8e), compiled to v1.0 envelopes
 * and then checked by validateA2uiMessages exactly like envelopes the AI writes itself.
 *
 *   surface("id", catalogId?, sendDataModel=, update=)   starts a surface's statements (a scope)
 *   deleteSurface("id")                                   deletes one
 *   name = Component(...)                                 a component; `root` is the top one
 *   name = value                                          a value substituted wherever `name` is used
 *   $/path = value                                        the data model
 *
 * A scope that declares `root` creates its surface (createSurface, the $/path values folded into its dataModel);
 * one without root, with update=true, or naming a surface that already exists updates it (updateComponents, then
 * one updateDataModel per $/path in order). Without surface(...), a new surface gets the first free id of
 * options.surfaceId / "default_surface", "default_surface_2", ...; an update goes to the surface shown last.
 *
 * Compatible subset (this compiler, not the full reference): one catalogue per surface (no per-component
 * catalogId overrides other than the surface's own), no standalone renderer function calls (callRendererFunction
 * is not supported in Bee Flow chat), no metadata/extensions, no token-splitting repairs across lines. Added for
 * weaker models: a string in a child slot becomes a Text, `<a2ui>` tags and a Markdown fence around the text are
 * ignored, named arguments in checks (?length(min=2, message="...")).
 *
 * Errors carry the 1-based line and column of the statement or component they belong to and one sentence the AI
 * can act on; formatA2uiExpressErrors writes them as lines.
 */

import { BASIC_FUNCTIONS } from './catalog.mjs';
import { BEEFLOW_COMPONENTS, a2uiCatalogFor } from './catalogBeeflow.mjs';
import { compileComponent } from './expressComponents.mjs';
import { ExpressError, tokenize } from './expressLex.mjs';
import { parseExpress } from './expressParse.mjs';
import { ScopeContext, compileData } from './expressValues.mjs';
import { foldData, segmentsOf } from './expressData.mjs';
import { A2UI_LIMITS, BEEFLOW_CATALOG_ID } from './limits.mjs';
import { emptyA2uiState, liveSurface } from './state.mjs';
import { hasOwn, isPlainObject, isSurfaceId } from './util.mjs';
import { validateA2uiMessages } from './validate.mjs';
import { prepareText, readCallArgs } from './expressText.mjs';

/** @typedef {import('./index.mjs').A2uiMessage} A2uiMessage */
/** @typedef {import('./index.mjs').A2uiState} A2uiState */
/** @typedef {import('./catalog.mjs').A2uiCatalog} A2uiCatalog */
/** @typedef {import('./expressParse.mjs').Statement} Statement */
/** @typedef {import('./expressParse.mjs').ExprNode} ExprNode */
/** @typedef {import('./expressValues.mjs').VarDef} VarDef */
/**
 * One error: where, what, and the validator's code (PARSE_ERROR for text that cannot be read).
 * @typedef {{ code: string, line: number, column: number, message: string, surfaceId?: string, path?: string }} A2uiExpressError
 */
/** @typedef {{ line: number, col: number }} Pos */
/**
 * @typedef {{ pos: Pos, surfaceId: string | null, catalogId: unknown, update: boolean, sendDataModel: boolean,
 *   assigns: Array<Extract<Statement, { type: 'assign' }>>, data: Array<Extract<Statement, { type: 'data' }>> }} Scope
 */
/** @typedef {{ state: A2uiState, options: { catalogId?: string, surfaceId?: string }, created: Map<string, { catalogId: string, ids: Set<string> }>, deleted: Set<string>, last: string | null }} Session */

const MAX_ERRORS = 25;

/**
 * @param {unknown} text  the Express text (sentinel tags and a Markdown fence around it are ignored)
 * @param {{ catalogId?: string, state?: A2uiState, surfaceId?: string }} [options]  catalogId: of new surfaces
 *   (default the Bee Flow catalogue); state: the conversation's surfaces; surfaceId: the id of a new surface
 *   written without surface(...)
 * @returns {{ ok: boolean, messages: A2uiMessage[], errors: A2uiExpressError[] }}
 */
export function compileA2uiExpress(text, options = {}) {
    const state = options.state && isPlainObject(options.state.surfaces) && Array.isArray(options.state.order) ? options.state : emptyA2uiState();
    /** @type {A2uiExpressError[]} */
    const errors = [];
    /** @param {Pos} pos @param {string} message */
    const fail = (pos, message) => { if (errors.length < MAX_ERRORS) errors.push({ code: 'VALIDATION_FAILED', line: pos.line, column: pos.col, message }); };
    /** @type {Statement[]} */
    let statements;
    try {
        if (typeof text !== 'string') throw new ExpressError(1, 1, 'Send the interface as Express text.');
        if (text.length > A2UI_LIMITS.expressChars) throw new ExpressError(1, 1, `The text has ${text.length} characters; at most ${A2UI_LIMITS.expressChars} are allowed.`);
        statements = parseExpress(tokenize(prepareText(text), Math.ceil(A2UI_LIMITS.expressChars / 2)));
        if (!statements.length) throw new ExpressError(1, 1, 'The text has no statements; write at least root = Component(...).');
    } catch (err) {
        if (!(err instanceof ExpressError)) throw err;
        return { ok: false, messages: [], errors: [{ code: 'PARSE_ERROR', line: err.line, column: err.col, message: err.message }] };
    }
    /** @type {Session} */
    const session = { state, options, created: new Map(), deleted: new Set(), last: lastLiveSurface(state) };
    /** @type {A2uiMessage[]} */
    const messages = [];
    /** @type {Array<{ pos: Pos, comps: Pos[] }>} */
    const sources = [];
    for (const item of splitScopes(statements, fail)) {
        if ('remove' in item) {
            messages.push({ version: '1.0', deleteSurface: { surfaceId: item.remove } });
            sources.push({ pos: item.pos, comps: [] });
            session.deleted.add(item.remove);
        } else {
            compileScope(item, session, fail, (message, source) => { messages.push(message); sources.push(source); });
        }
    }
    if (errors.length) return { ok: false, messages: [], errors };
    const result = validateA2uiMessages(messages, { state });
    if (result.ok) return { ok: true, messages: result.messages, errors: [] };
    return { ok: false, messages: [], errors: result.errors.map((e) => ({ ...e, ...positionOf(e.path, sources), message: e.message })) };
}

/**
 * Errors as lines the AI reads: `Line 3, column 9: ...`.
 * @param {A2uiExpressError[]} errors
 */
export function formatA2uiExpressErrors(errors) {
    return errors.map((e) => `Line ${e.line}, column ${e.column}: ${e.message}`).join('\n');
}

/**
 * @param {string | undefined} path  a validator error's JSON Pointer into the messages
 * @param {Array<{ pos: Pos, comps: Pos[] }>} sources
 * @returns {{ line: number, column: number }}
 */
function positionOf(path, sources) {
    const parts = (path || '').split('/');
    const source = sources[Number(parts[1])];
    if (!source) return { line: 1, column: 1 };
    const comp = parts[3] === 'components' ? source.comps[Number(parts[4])] : undefined;
    const pos = comp || source.pos;
    return { line: pos.line, column: pos.col };
}

/** @param {A2uiState} state */
function lastLiveSurface(state) {
    for (let i = state.order.length - 1; i >= 0; i--) if (liveSurface(state, state.order[i])) return state.order[i];
    return null;
}

/**
 * The statements grouped per surface, in order; deleteSurface lines between them.
 * @param {Statement[]} statements
 * @param {(pos: Pos, message: string) => void} fail
 * @returns {Array<Scope | { remove: string, pos: Pos }>}
 */
function splitScopes(statements, fail) {
    /** @type {Array<Scope | { remove: string, pos: Pos }>} */
    const out = [];
    /** @type {Scope | null} */
    let scope = null;
    for (const st of statements) {
        try {
            if (st.type !== 'expr') {
                if (!scope) out.push(scope = newScope(st, {}));
                if (st.type === 'assign') scope.assigns.push(st);
                else scope.data.push(st);
                continue;
            }
            const call = st.value;
            if (call.type !== 'call' || (call.name !== 'surface' && call.name !== 'deleteSurface')) {
                const name = call.type === 'call' ? call.name : 'this';
                throw new ExpressError(st.line, st.col, `${name}(...) cannot stand on its own line; only surface(...) and deleteSurface(...) can. Put an action in a Button: action=openUrl("...").`);
            }
            if (call.name === 'deleteSurface') {
                const args = readCallArgs(call, ['surfaceId'], 'deleteSurface');
                out.push({ remove: surfaceIdArg(args.surfaceId, st), pos: st });
                scope = null;
            } else {
                out.push(scope = newScope(st, readCallArgs(call, ['surfaceId', 'catalogId', 'sendDataModel', 'update'], 'surface')));
            }
        } catch (err) {
            if (!(err instanceof ExpressError)) throw err;
            fail(err, err.message);
        }
    }
    return out;
}

/**
 * @param {Pos} pos
 * @param {Record<string, unknown>} args  the literal arguments of surface(...), or {} without one
 * @returns {Scope}
 */
function newScope(pos, args) {
    return {
        pos: { line: pos.line, col: pos.col },
        surfaceId: hasOwn(args, 'surfaceId') ? surfaceIdArg(args.surfaceId, pos) : null,
        catalogId: args.catalogId ?? null,
        update: args.update === true,
        sendDataModel: args.sendDataModel === true,
        assigns: [],
        data: [],
    };
}

/**
 * @param {unknown} value
 * @param {Pos} pos
 */
function surfaceIdArg(value, pos) {
    if (!isSurfaceId(value)) throw new ExpressError(pos.line, pos.col, 'A surface id is a "string" of letters, digits and _, such as surface("order_42").');
    return value;
}

/**
 * @param {Scope} scope
 * @param {Session} session
 * @param {(pos: Pos, message: string) => void} fail
 * @param {(message: A2uiMessage, source: { pos: Pos, comps: Pos[] }) => void} emit
 */
function compileScope(scope, session, fail, emit) {
    const hasRoot = scope.assigns.some((a) => a.name === 'root');
    const target = targetOf(scope, hasRoot, session);
    const catalog = catalogOf(scope, target, session);
    if (!catalog) {
        fail(scope.pos, `Unknown catalogue ${JSON.stringify(scope.catalogId)}; leave it out to use the Bee Flow catalogue.`);
        return;
    }
    if (!scope.assigns.length && !scope.data.length) {
        fail(scope.pos, `surface("${target.id}") is followed by nothing; write its components or $/path values after it.`);
        return;
    }
    const known = session.created.get(target.id)?.ids;
    const existing = new Set(known || Object.keys(liveSurface(session.state, target.id)?.components || {}));
    const ctx = new ScopeContext(catalog, declare(scope, catalog, fail), existing);
    compileComponents(scope, ctx, fail);
    if (target.create || known) session.created.set(target.id, { catalogId: catalog.id, ids: new Set([...existing, ...ctx.components.map((c) => c.id)]) });
    session.last = target.id;
    emitScope(scope, target, catalog, ctx, { fail, emit });
}

/**
 * Every component variable of the scope, in statement order; a component with an error leaves nothing behind.
 * @param {Scope} scope
 * @param {ScopeContext} ctx
 * @param {(pos: Pos, message: string) => void} fail
 */
function compileComponents(scope, ctx, fail) {
    for (const st of scope.assigns) {
        const def = ctx.vars.get(st.name);
        if (!def?.component || def.node !== st.value || st.value.type !== 'call') continue;
        const mark = ctx.components.length;
        try {
            compileComponent(st.value, def.id, ctx);
        } catch (err) {
            if (!(err instanceof ExpressError)) throw err;
            ctx.components.length = mark;
            ctx.positions.length = mark;
            fail(err, err.message);
        }
    }
}

/**
 * The surface a scope writes to, and whether it creates it.
 * @param {Scope} scope
 * @param {boolean} hasRoot
 * @param {Session} session
 */
function targetOf(scope, hasRoot, session) {
    /** @param {string} id */
    const live = (id) => !session.deleted.has(id) && (session.created.has(id) || !!liveSurface(session.state, id));
    if (scope.surfaceId) return { id: scope.surfaceId, create: hasRoot && !scope.update && !live(scope.surfaceId) };
    if (!hasRoot || scope.update) return { id: session.last || 'default_surface', create: false };
    /** @param {string} id */
    const taken = (id) => session.created.has(id) || hasOwn(session.state.surfaces, id);
    const base = session.options.surfaceId && isSurfaceId(session.options.surfaceId) ? session.options.surfaceId : 'default_surface';
    let id = base;
    for (let n = 2; taken(id); n++) id = `${base}_${n}`;
    return { id, create: true };
}

/**
 * @param {Scope} scope
 * @param {{ id: string, create: boolean }} target
 * @param {Session} session
 * @returns {A2uiCatalog | null}
 */
function catalogOf(scope, target, session) {
    if (scope.catalogId !== null) return a2uiCatalogFor(scope.catalogId);
    if (!target.create) {
        const id = session.created.get(target.id)?.catalogId ?? liveSurface(session.state, target.id)?.catalogId;
        if (id) return a2uiCatalogFor(id);
    }
    return a2uiCatalogFor(session.options.catalogId ?? BEEFLOW_CATALOG_ID);
}

/**
 * The scope's variables: which hold a component (and its id), which hold a value.
 * @param {Scope} scope
 * @param {A2uiCatalog} catalog
 * @param {(pos: Pos, message: string) => void} fail
 * @returns {Map<string, VarDef>}
 */
function declare(scope, catalog, fail) {
    /** @type {Map<string, VarDef>} */
    const vars = new Map();
    for (const st of scope.assigns) {
        if (vars.has(st.name)) {
            fail(st, `${st.name} is assigned twice in this surface; give the second one another name.`);
            continue;
        }
        const node = st.value;
        const component = node.type === 'call' && hasOwn(catalog.components, node.name);
        if (node.type === 'call' && !component) unknownCall(node, catalog, fail);
        if (st.name === 'root' && !component) fail(st.value, 'root is the top component of the surface: root = Card(...), Column(...) or another component.');
        const idArg = node.type === 'call' ? node.args.find((a) => a.name === 'id') : undefined;
        const id = component && idArg?.value.type === 'lit' && typeof idArg.value.value === 'string' ? idArg.value.value : st.name;
        vars.set(st.name, { name: st.name, node, component, id });
    }
    return vars;
}

/**
 * A call a variable holds that is no component of the catalogue: a component of the other catalogue, or a name that
 * is neither a component nor a function.
 * @param {Extract<ExprNode, { type: 'call' }>} node
 * @param {A2uiCatalog} catalog
 * @param {(pos: Pos, message: string) => void} fail
 */
function unknownCall(node, catalog, fail) {
    if (hasOwn(BEEFLOW_COMPONENTS, node.name)) {
        fail(node, `${node.name} is not in this surface's catalogue; create the surface with the Bee Flow catalogue to use it.`);
    } else if (!hasOwn(BASIC_FUNCTIONS, node.name) && node.name !== 'Event') {
        fail(node, `Unknown component or function ${node.name}; the components are ${catalog.names.join(', ')}.`);
    }
}

/**
 * The scope's messages: createSurface, or updateComponents and updateDataModel.
 * @param {Scope} scope
 * @param {{ id: string, create: boolean }} target
 * @param {A2uiCatalog} catalog
 * @param {ScopeContext} ctx
 * @param {{ fail: (pos: Pos, message: string) => void, emit: (message: A2uiMessage, source: { pos: Pos, comps: Pos[] }) => void }} out
 */
function emitScope(scope, target, catalog, ctx, out) {
    const comps = ctx.positions;
    if (target.create) {
        /** @type {NonNullable<A2uiMessage['createSurface']>} */
        const body = { surfaceId: target.id, catalogId: catalog.id, components: ctx.components };
        if (scope.data.length) body.dataModel = foldData(scope.data, ctx, out.fail);
        if (scope.sendDataModel) body.sendDataModel = true;
        out.emit({ version: '1.0', createSurface: body }, { pos: scope.pos, comps });
        return;
    }
    if (ctx.components.length) out.emit({ version: '1.0', updateComponents: { surfaceId: target.id, components: ctx.components } }, { pos: scope.pos, comps });
    for (const st of scope.data) {
        try {
            const segments = segmentsOf(st);
            const value = compileData(st.value, ctx);
            if (!segments.length && !isPlainObject(value)) throw new ExpressError(st.line, st.col, 'The whole data model ($/) is replaced by a map: $/ = {key: value}.');
            out.emit({ version: '1.0', updateDataModel: { surfaceId: target.id, path: `/${segments.join('/')}`, value } }, { pos: st, comps: [] });
        } catch (err) {
            if (!(err instanceof ExpressError)) throw err;
            out.fail(err, err.message);
        }
    }
}
