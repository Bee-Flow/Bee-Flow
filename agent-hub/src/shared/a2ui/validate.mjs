// @typecheck strict
/**
 * A2UI: validateA2uiMessages, the check every call passes before anything of it is shown.
 *
 * The call (an array of envelopes, one envelope, or JSON text: an array, an object or JSONL) is checked against
 * its catalogue (basic or Bee Flow) and against the surfaces the conversation already has (options.state), message by message
 * as if applied in order, and then each surface it touched is checked whole. All or nothing: `ok` false means
 * nothing is shown and `errors` (the protocol's standard format, a JSON Pointer `path` into the submitted array
 * and one sentence each) go back to the AI so it can send a corrected call.
 *
 * Refused: a version other than "1.0" (v0.9 is upgraded first with allowV09), anything but exactly one message key
 * per envelope, callRendererFunction / agentFunctionResponse (UNSUPPORTED), a createSurface on an id that exists or
 * was deleted and an update of an unknown or deleted surface (INTEGRITY_ERROR), another catalogue and HtmlFrame /
 * McpApp without allowHtml (UNSUPPORTED), `theme`, invalid
 * or duplicate component ids, unknown components, properties, functions or arguments, wrong value kinds, missing
 * required properties, references to components that do not exist, loops, a tree without `root`, @checks on a
 * component that is not checkable, openUrl outside a Button's action.functionCall, unsafe regex patterns, single-@
 * keys that are not directives, and everything over A2UI_LIMITS.
 */

import { BEEFLOW_CATALOG, a2uiCatalogFor } from './catalogBeeflow.mjs';
import { A2UI_LIMITS, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID } from './limits.mjs';
import { applyA2uiMessages, emptyA2uiState, liveSurface } from './state.mjs';
import { isJsonPointer } from './pointer.mjs';
import { isV09Envelope, upgradeV09Message } from './upgrade.mjs';
import { hasOwn, isPlainObject, isSurfaceId, jsonBytes } from './util.mjs';
import { checkComponent, checkComponentTree } from './validateComponents.mjs';
import { MESSAGE_KEYS, UNSUPPORTED_KEYS, readInput, surfaceIdOf, withinSizeLimits } from './validateInput.mjs';
import { Report, ValueChecker, child, onlyKeys, typeName } from './validateValues.mjs';
import { checkMetadata } from './validateProps.mjs';

/** @typedef {import('./index.mjs').A2uiMessage} A2uiMessage */
/** @typedef {import('./index.mjs').A2uiState} A2uiState */
/** @typedef {import('./index.mjs').A2uiError} A2uiError */
/** @typedef {{ path: string, comps: Map<string, string> }} SurfaceSource */
/**
 * What one call is checked with: the state so far, where each touched surface was last changed, the surfaces
 * whose createSurface failed in this call (later messages to them are not reported again), whether HtmlFrame
 * and McpApp are allowed, and, with retireOldest, how room is made at the surface cap.
 * @typedef {{ state: A2uiState, report: Report, sources: Map<string, SurfaceSource>, failed: Set<string>, allowHtml: boolean, retire: Retire | null }} CallContext
 */
/**
 * retireOldest: the surfaces this call names (never retired), the deleteSurface messages made to free room that
 * still go before the current message, and every surface retired so far.
 * @typedef {{ named: Set<string>, pending: A2uiMessage[], retired: string[] }} Retire
 */
const SURFACE_ID_HINT = `a surfaceId is 1 to ${A2UI_LIMITS.idLength} letters, digits, _, -, . or :, such as "order_summary"`;

/**
 * Surfaces use the basic catalogue or the Bee Flow one (catalogBeeflow.mjs). HtmlFrame and McpApp pass only with
 * `allowHtml: true`, which the server sets for the surfaces it builds itself; without it they are UNSUPPORTED.
 *
 * At A2UI_LIMITS.surfacesPerConversation a createSurface fails with an error that names the oldest surfaces and the
 * deleteSurface that frees one. With `retireOldest: true` (the server's tools) the oldest live surfaces the call does
 * not name are deleted instead: a deleteSurface goes into `messages` right before the createSurface, and `retired`
 * lists them (the answer that showed one keeps it as an earlier version).
 *
 * @param {unknown} raw  an array of envelopes, one envelope, or JSON text (array, object or JSONL)
 * @param {{ state?: A2uiState, allowV09?: boolean, allowHtml?: boolean, retireOldest?: boolean }} [options]
 * @returns {{ ok: boolean, messages: A2uiMessage[], errors: A2uiError[], retired: string[] }}
 */
export function validateA2uiMessages(raw, options = {}) {
    const report = new Report();
    const allowHtml = options.allowHtml === true;
    const list = readInput(raw, report, allowHtml);
    if (!list) return { ok: false, messages: [], errors: report.errors, retired: [] };
    const start = options.state && isPlainObject(options.state.surfaces) && Array.isArray(options.state.order) ? options.state : emptyA2uiState();
    const envelopes = list.map((item) => (options.allowV09 && isV09Envelope(item) ? upgradeV09Message(item) : item));
    /** @type {Retire | null} */
    const retire = options.retireOldest === true ? { named: new Set(envelopes.map(surfaceIdOf)), pending: [], retired: [] } : null;
    /** @type {CallContext} */
    const call = { state: start, report, sources: new Map(), failed: new Set(), allowHtml, retire };
    /** @type {A2uiMessage[]} */
    const messages = [];
    envelopes.forEach((envelope, i) => {
        if (report.full) return;
        if (!envelope) {
            report.add('UNSUPPORTED', surfaceIdOf(list[i]), `/${i}`, 'This v0.9 message has no A2UI v1.0 form; send createSurface, updateComponents, updateDataModel or deleteSurface.');
            return;
        }
        const message = checkEnvelope(envelope, `/${i}`, call);
        if (retire) messages.push(...retire.pending.splice(0));
        if (message) {
            call.state = applyA2uiMessages(call.state, [message]);
            messages.push(message);
        }
    });
    if (!report.errors.length) checkTouchedSurfaces(call);
    const ok = report.errors.length === 0;
    return { ok, messages: ok ? messages : [], errors: report.errors, retired: ok && retire ? retire.retired : [] };
}

/**
 * One envelope: its shape, then its message. The message when it may be applied, else null.
 * @param {unknown} envelope
 * @param {string} path
 * @param {CallContext} call
 * @returns {A2uiMessage | null}
 */
function checkEnvelope(envelope, path, call) {
    const c = new ValueChecker(call.report, surfaceIdOf(envelope), catalogOf(envelope, call), call.allowHtml);
    if (!isPlainObject(envelope)) {
        c.fail(path, `Each message is an object such as {"version":"1.0","createSurface":{...}}, got ${typeName(envelope)}.`);
        return null;
    }
    if (!withinSizeLimits(envelope, path, c, 0)) return null;
    if (envelope.version !== '1.0') {
        const hint = isV09Envelope(envelope) ? ' This is a v0.9 message; write it as v1.0.' : '';
        c.fail(child(path, 'version'), `Every message needs "version": "1.0".${hint}`);
        return null;
    }
    const keys = Object.keys(envelope).filter((k) => k !== 'version');
    const unsupported = keys.find((k) => UNSUPPORTED_KEYS.includes(k));
    if (unsupported) {
        c.fail(child(path, unsupported), `${unsupported} is not supported here; the interface only shows components, and a Button's action.event reaches you as the person's next message.`, 'UNSUPPORTED');
        return null;
    }
    if (keys.length !== 1 || !MESSAGE_KEYS.includes(keys[0])) {
        c.fail(path, `A message has "version" and exactly one of ${MESSAGE_KEYS.join(', ')}; this one has ${keys.length ? keys.map((k) => `"${k}"`).join(', ') : 'none'}.`);
        return null;
    }
    const key = keys[0];
    const body = envelope[key];
    const bodyPath = child(path, key);
    if (!isPlainObject(body)) {
        c.fail(bodyPath, `${key} must be an object.`);
        return null;
    }
    const before = call.report.errors.length;
    BODY_CHECKS[key](body, bodyPath, c, call);
    return call.report.errors.length === before ? /** @type {A2uiMessage} */ (envelope) : null;
}

/**
 * The catalogue an envelope's components are checked against: the one its createSurface names, or the one of the
 * surface it updates; the Bee Flow catalogue (the widest) when that is unknown, so only the real error is reported.
 * @param {unknown} envelope
 * @param {CallContext} call
 */
function catalogOf(envelope, call) {
    if (!isPlainObject(envelope)) return BEEFLOW_CATALOG;
    const create = envelope.createSurface;
    const id = isPlainObject(create) ? create.catalogId : liveSurface(call.state, surfaceIdOf(envelope))?.catalogId;
    return a2uiCatalogFor(id) || BEEFLOW_CATALOG;
}

/** @type {Record<string, (body: Record<string, unknown>, path: string, c: ValueChecker, call: CallContext) => void>} */
const BODY_CHECKS = {
    createSurface: checkCreate,
    updateComponents: checkUpdateComponents,
    updateDataModel: checkUpdateDataModel,
    deleteSurface: (body, path, c, call) => {
        onlyKeys(body, ['surfaceId'], path, c, 'deleteSurface');
        if (existingSurface(body, path, c, call)) checkBeforeDelete(call, /** @type {string} */ (body.surfaceId));
    },
};

/**
 * @param {Record<string, unknown>} body
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallContext} call
 */
function checkCreate(body, path, c, call) {
    if (hasOwn(body, 'theme')) c.fail(child(path, 'theme'), 'theme is not part of A2UI v1.0; leave it out (the chat applies its own look).');
    onlyKeys(body, ['surfaceId', 'catalogId', 'sendDataModel', 'components', 'dataModel', 'metadata', 'theme'], path, c, 'createSurface');
    const id = body.surfaceId;
    if (!isSurfaceId(id)) {
        c.fail(child(path, 'surfaceId'), `Invalid surfaceId ${typeName(id)}: ${SURFACE_ID_HINT}.`);
        if (typeof id === 'string') call.failed.add(id);
        return;
    }
    const before = call.report.errors.length;
    if (hasOwn(call.state.surfaces, id)) {
        const deleted = call.state.surfaces[id].deleted;
        c.fail(child(path, 'surfaceId'), deleted
            ? `Surface "${id}" was deleted, and surface ids are never reused; create it under a new surfaceId.`
            : `Surface "${id}" already exists; change it with updateComponents or updateDataModel, or create a new surfaceId.`, 'INTEGRITY_ERROR');
    }
    checkCreateFields(body, path, c);
    const full = roomForOneMore(call);
    if (full) c.fail(child(path, 'surfaceId'), full);
    if (hasOwn(body, 'components')) checkComponentList(body.components, child(path, 'components'), c, id, call);
    if (call.report.errors.length > before) call.failed.add(id);
    else touch(call, id, path);
}

/**
 * Room for one more surface under A2UI_LIMITS.surfacesPerConversation. With retireOldest the oldest live surfaces this
 * call does not name are deleted (applied to the state now; validateA2uiMessages places the deleteSurface before the
 * createSurface). Null when there is room; else the error, naming the oldest surfaces and the message that frees one.
 * @param {CallContext} call
 * @returns {string | null}
 */
function roomForOneMore(call) {
    const live = call.state.order.filter((s) => !call.state.surfaces[s].deleted);
    const over = live.length - A2UI_LIMITS.surfacesPerConversation + 1;
    if (over <= 0) return null;
    const retire = call.retire;
    const spare = retire ? live.filter((s) => !retire.named.has(s)).slice(0, over) : [];
    if (!retire || spare.length < over) return surfaceCapError(live);
    for (const surfaceId of spare) {
        /** @type {A2uiMessage} */
        const message = { version: '1.0', deleteSurface: { surfaceId } };
        call.state = applyA2uiMessages(call.state, [message]);
        retire.pending.push(message);
        retire.retired.push(surfaceId);
    }
    return null;
}

/**
 * @param {string[]} live  the live surface ids, oldest first
 * @returns {string}
 */
function surfaceCapError(live) {
    const first = live[0];
    const oldest = live.slice(0, 5).map((s) => `"${s}"`).join(', ');
    return `This conversation already shows ${live.length} surfaces, the most allowed. Free one first: put {"version":"1.0","deleteSurface":{"surfaceId":"${first}"}} before this createSurface (in Express: deleteSurface("${first}")), or update an existing surface instead. The oldest: ${oldest}.`;
}

/**
 * createSurface's catalogId, sendDataModel, dataModel and metadata.
 * @param {Record<string, unknown>} body
 * @param {string} path
 * @param {ValueChecker} c
 */
function checkCreateFields(body, path, c) {
    if (!hasOwn(body, 'catalogId')) c.fail(path, `createSurface needs "catalogId": "${BEEFLOW_CATALOG_ID}".`);
    else if (!a2uiCatalogFor(body.catalogId)) c.fail(child(path, 'catalogId'), `Unknown catalogue; use "catalogId": "${BEEFLOW_CATALOG_ID}" (or the basic "${BASIC_CATALOG_ID}").`, 'UNSUPPORTED');
    if (hasOwn(body, 'sendDataModel') && typeof body.sendDataModel !== 'boolean') c.fail(child(path, 'sendDataModel'), 'sendDataModel is true or false.');
    if (hasOwn(body, 'dataModel') && !isPlainObject(body.dataModel)) c.fail(child(path, 'dataModel'), 'dataModel is a JSON object.');
    if (hasOwn(body, 'metadata')) checkMetadata(body.metadata, child(path, 'metadata'), c);
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallContext} call
 */
function checkUpdateComponents(body, path, c, call) {
    onlyKeys(body, ['surfaceId', 'components'], path, c, 'updateComponents');
    const known = existingSurface(body, path, c, call);
    if (!hasOwn(body, 'components')) {
        c.fail(path, 'updateComponents needs "components": an array of components.');
        return;
    }
    const before = call.report.errors.length;
    checkComponentList(body.components, child(path, 'components'), c, known ? /** @type {string} */ (body.surfaceId) : null, call);
    if (known && call.report.errors.length === before) touch(call, /** @type {string} */ (body.surfaceId), path);
}

/**
 * @param {Record<string, unknown>} body
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallContext} call
 */
function checkUpdateDataModel(body, path, c, call) {
    onlyKeys(body, ['surfaceId', 'path', 'value'], path, c, 'updateDataModel');
    const known = existingSurface(body, path, c, call);
    if (hasOwn(body, 'path') && !(body.path === '/' || isJsonPointer(body.path))) {
        c.fail(child(path, 'path'), 'path is a JSON Pointer such as "/user/name" ("/" or no path: the whole data model).');
    }
    if (!hasOwn(body, 'value')) {
        c.fail(path, 'updateDataModel needs "value" (null deletes the key at path).');
        return;
    }
    const root = !hasOwn(body, 'path') || body.path === '/' || body.path === '';
    if (root && body.value !== null && !isPlainObject(body.value)) c.fail(child(path, 'value'), 'The whole data model (no path, or "/") is replaced by a JSON object.');
    if (known) touch(call, /** @type {string} */ (body.surfaceId), path);
}

/**
 * Whether the body's surfaceId names a live surface; reports it when not.
 * @param {Record<string, unknown>} body
 * @param {string} path
 * @param {ValueChecker} c
 * @param {CallContext} call
 */
function existingSurface(body, path, c, call) {
    const id = body.surfaceId;
    if (!isSurfaceId(id)) {
        c.fail(child(path, 'surfaceId'), `Invalid surfaceId ${typeName(id)}: ${SURFACE_ID_HINT}.`);
        return false;
    }
    if (liveSurface(call.state, id)) return true;
    if (call.failed.has(id)) {
        c.fail(child(path, 'surfaceId'), `Surface "${id}" was not created because its createSurface has errors.`);
        return false;
    }
    const deleted = hasOwn(call.state.surfaces, id);
    c.fail(child(path, 'surfaceId'), deleted
        ? `Surface "${id}" was deleted; create a new surface instead.`
        : `There is no surface "${id}"; send createSurface for it first.`, 'INTEGRITY_ERROR');
    return false;
}

/**
 * @param {unknown} list
 * @param {string} path
 * @param {ValueChecker} c
 * @param {string | null} surfaceId  null when the surface is unknown (the components are still checked)
 * @param {CallContext} call
 */
function checkComponentList(list, path, c, surfaceId, call) {
    if (!Array.isArray(list) || list.length === 0) {
        c.fail(path, 'components is a non-empty array of components.');
        return;
    }
    if (list.length > A2UI_LIMITS.componentsPerSurface) {
        c.fail(path, `At most ${A2UI_LIMITS.componentsPerSurface} components per surface; this list has ${list.length}.`);
        return;
    }
    const seen = new Set();
    list.forEach((comp, i) => checkComponent(comp, child(path, i), c, seen));
    if (surfaceId === null) return;
    const source = sourceOf(call, surfaceId, path);
    list.forEach((comp, i) => {
        if (isPlainObject(comp) && typeof comp.id === 'string') source.comps.set(comp.id, child(path, i));
    });
}

/**
 * @param {CallContext} call
 * @param {string} surfaceId
 * @param {string} path
 * @returns {SurfaceSource}
 */
function sourceOf(call, surfaceId, path) {
    let source = call.sources.get(surfaceId);
    if (!source) {
        source = { path, comps: new Map() };
        call.sources.set(surfaceId, source);
    }
    return source;
}

/**
 * Records that this message changed the surface (the path errors about the whole surface point to).
 * @param {CallContext} call
 * @param {string} surfaceId
 * @param {string} path  the message body
 */
function touch(call, surfaceId, path) {
    sourceOf(call, surfaceId, path).path = path;
}

/**
 * A surface this call changed and now deletes is still checked as it stood (its messages are shown in order).
 * @param {CallContext} call
 * @param {string} surfaceId
 */
function checkBeforeDelete(call, surfaceId) {
    const source = call.sources.get(surfaceId);
    const surface = liveSurface(call.state, surfaceId);
    call.sources.delete(surfaceId);
    if (source && surface) checkSurface(surface, source, new ValueChecker(call.report, surfaceId));
}

/**
 * @param {import('./index.mjs').A2uiSurface} surface
 * @param {SurfaceSource} source
 * @param {ValueChecker} c
 */
function checkSurface(surface, source, c) {
    checkComponentTree(surface, source, c);
    const bytes = jsonBytes(surface.dataModel);
    if (bytes > A2UI_LIMITS.dataModelBytes) {
        c.fail(source.path, `The data model of surface "${surface.surfaceId}" would be ${bytes} bytes; at most ${A2UI_LIMITS.dataModelBytes} are allowed.`);
    }
}

/**
 * Every surface the call changed, whole: its component tree and the size of its data model.
 * @param {CallContext} call
 */
function checkTouchedSurfaces(call) {
    for (const [surfaceId, source] of call.sources) {
        const surface = liveSurface(call.state, surfaceId);
        if (!surface) continue;
        checkSurface(surface, source, new ValueChecker(call.report, surfaceId));
    }
}
