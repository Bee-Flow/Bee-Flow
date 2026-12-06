// @typecheck strict
/**
 * A2UI: the surfaces of a conversation, as a pure reducer over the messages.
 *
 *   createSurface     a new surface; its dataModel is applied before its components, so they bind against it
 *   updateComponents  each component replaces the one with its id in full
 *   updateDataModel   upsert at `path` (default `/`, the whole model); a null value deletes the key
 *   deleteSurface     the surface is marked deleted and emptied; its id stays taken
 *
 * The input state is never changed. Messages are expected to have passed validateA2uiMessages; one that does not
 * fit (an unknown or deleted surface, a second createSurface) is skipped, never thrown on.
 */

import { BASIC_CATALOG_ID } from './limits.mjs';
import { setPointer } from './pointer.mjs';
import { hasOwn, isPlainObject, isSurfaceId, withKey } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiState} A2uiState */
/** @typedef {import('./index.mjs').A2uiSurface} A2uiSurface */
/** @typedef {import('./index.mjs').A2uiComponent} A2uiComponent */
/** @typedef {import('./index.mjs').A2uiMessage} A2uiMessage */

/** @returns {A2uiState} */
export function emptyA2uiState() {
    return { surfaces: {}, order: [] };
}

/**
 * The state after `messages`, in order.
 * @param {A2uiState} state
 * @param {readonly unknown[]} messages
 * @returns {A2uiState}
 */
export function applyA2uiMessages(state, messages) {
    let next = state;
    for (const message of messages) next = applyOne(next, message);
    return next;
}

/**
 * The surfaces of a conversation from the `a2ui` lists of its answers, oldest first (a missing list is skipped).
 * @param {ReadonlyArray<readonly unknown[] | null | undefined>} lists
 * @returns {A2uiState}
 */
export function foldA2uiHistory(lists) {
    let state = emptyA2uiState();
    for (const list of lists) {
        if (Array.isArray(list)) state = applyA2uiMessages(state, list);
    }
    return state;
}

/**
 * The live (not deleted) surface with this id, if any.
 * @param {A2uiState} state
 * @param {unknown} surfaceId
 * @returns {A2uiSurface | undefined}
 */
export function liveSurface(state, surfaceId) {
    if (typeof surfaceId !== 'string' || !hasOwn(state.surfaces, surfaceId)) return undefined;
    const surface = state.surfaces[surfaceId];
    return surface.deleted ? undefined : surface;
}

/**
 * @param {A2uiState} state
 * @param {unknown} message
 * @returns {A2uiState}
 */
function applyOne(state, message) {
    if (!isPlainObject(message)) return state;
    if (isPlainObject(message.createSurface)) return create(state, message.createSurface);
    if (isPlainObject(message.updateComponents)) {
        const body = message.updateComponents;
        return updateSurface(state, body.surfaceId, (s) => ({ ...s, components: withComponents(s.components, body.components) }));
    }
    if (isPlainObject(message.updateDataModel)) {
        const body = message.updateDataModel;
        const path = typeof body.path === 'string' ? body.path : '/';
        return updateSurface(state, body.surfaceId, (s) => ({ ...s, dataModel: setPointer(s.dataModel, path, body.value) }));
    }
    if (isPlainObject(message.deleteSurface)) {
        return updateSurface(state, message.deleteSurface.surfaceId, (s) => ({ ...s, components: {}, dataModel: {}, deleted: true }));
    }
    return state;
}

/**
 * @param {A2uiState} state
 * @param {Record<string, unknown>} body
 * @returns {A2uiState}
 */
function create(state, body) {
    const id = body.surfaceId;
    if (!isSurfaceId(id) || hasOwn(state.surfaces, id)) return state;
    /** @type {A2uiSurface} */
    const surface = {
        surfaceId: id,
        catalogId: typeof body.catalogId === 'string' ? body.catalogId : BASIC_CATALOG_ID,
        sendDataModel: body.sendDataModel === true,
        components: withComponents({}, body.components),
        dataModel: isPlainObject(body.dataModel) ? body.dataModel : {},
        deleted: false,
    };
    return { surfaces: withKey(state.surfaces, id, surface), order: [...state.order, id] };
}

/**
 * @param {A2uiState} state
 * @param {unknown} surfaceId
 * @param {(s: A2uiSurface) => A2uiSurface} change
 * @returns {A2uiState}
 */
function updateSurface(state, surfaceId, change) {
    const surface = liveSurface(state, surfaceId);
    if (!surface) return state;
    return { surfaces: withKey(state.surfaces, surface.surfaceId, change(surface)), order: state.order };
}

/**
 * @param {Record<string, A2uiComponent>} components
 * @param {unknown} list
 * @returns {Record<string, A2uiComponent>}
 */
function withComponents(components, list) {
    if (!Array.isArray(list)) return components;
    /** @type {Record<string, A2uiComponent>} */
    const out = { ...components };
    for (const item of list) {
        if (isPlainObject(item) && typeof item.id === 'string' && typeof item.component === 'string') {
            Object.defineProperty(out, item.id, { value: item, enumerable: true, writable: true, configurable: true });
        }
    }
    return out;
}
