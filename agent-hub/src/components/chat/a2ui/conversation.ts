/**
 * The A2UI surfaces of one conversation (shared core: @shared/a2ui). Every answer of the AI may carry an `a2ui` list
 * (SSE `a2ui`, stored on the answer); folded in order they give each surface's state after every answer.
 *
 * A surface follows the conversation: it is drawn in full under the LATEST answer that created or changed it (its
 * `owner`), so a change the person asked for shows under the answer that made it. Every earlier answer that touched
 * it keeps a version: the surface as it was at the end of that answer (`versions`, read-only, at most
 * MAX_VERSIONS per surface). A deleted surface has no owner; its versions stay as history.
 *
 * The data model a person sees is the AI's model with their own edits on top (two-way binding, ./localModel.ts). An
 * edit stands until the AI updates that part of the model: `updates` lists, per surface, every path the AI wrote.
 */
import { applyA2uiMessages, emptyA2uiState } from '@shared/a2ui/index.mjs';
import type { A2uiMessage, A2uiState, A2uiSurface } from '@shared/a2ui/index.mjs';

/** The surface as it was at the end of one answer. */
export interface A2uiVersion {
    /** The answer this is the state after. */
    msgId: string;
    surface: A2uiSurface;
    /** The AI's updates of the surface up to then (./localModel.ts). */
    updates: readonly string[];
}

export interface A2uiConversation {
    state: A2uiState;
    /** surfaceId -> the answer that shows it live: the latest that created or changed it. A deleted surface has none. */
    owners: Record<string, string>;
    /** surfaceId -> the answer that created it (stable while the surface moves along). */
    creators: Record<string, string>;
    /** surfaceId -> the data-model paths the AI updated after creating it, in order ('' is the whole model). */
    updates: Record<string, string[]>;
    /** surfaceId -> its versions, oldest first; the last one of a live surface is its current state. */
    versions: Record<string, A2uiVersion[]>;
    /** answer id -> the surfaces it created or changed, in the order it first touched them. */
    touched: Record<string, string[]>;
}

/** One place a surface shows under an answer. */
export interface A2uiPlace {
    surfaceId: string;
    /** This answer shows the surface live (the newest version, interactive). */
    live: boolean;
    /** The surface as this answer left it, when that version was kept. */
    version: A2uiVersion | null;
    /** The surface still exists (live under a later answer, or here). */
    exists: boolean;
}

interface A2uiMessageHolder {
    id?: string;
    role?: string;
    a2ui?: unknown;
}

/** Versions kept per surface: the first and the newest stay when older ones are dropped. */
export const MAX_VERSIONS = 20;

const EMPTY_UPDATES: readonly string[] = Object.freeze([]);
const EMPTY_VERSIONS: readonly A2uiVersion[] = Object.freeze([]);

/** The A2UI messages an answer carries, or an empty list. */
function a2uiListOf(msg: A2uiMessageHolder | null | undefined): A2uiMessage[] {
    const list = msg?.a2ui;
    if (!Array.isArray(list)) return [];
    return list.filter((m): m is A2uiMessage => !!m && typeof m === 'object' && !Array.isArray(m));
}

/** '' for the whole model ('/' or no path), else the pointer as written. */
export function normalisePath(path: unknown): string {
    return typeof path !== 'string' || path === '/' ? '' : path;
}

/** The surface a message is about, whichever of the four it is. */
function surfaceIdOf(message: A2uiMessage): string | null {
    const id = message.createSurface?.surfaceId ?? message.updateComponents?.surfaceId
        ?? message.updateDataModel?.surfaceId ?? message.deleteSurface?.surfaceId;
    return typeof id === 'string' ? id : null;
}

function noteMessage(conv: A2uiConversation, message: A2uiMessage, msgId: string) {
    const created = message.createSurface?.surfaceId;
    if (typeof created === 'string' && !(created in conv.creators) && conv.state.surfaces[created]) {
        conv.creators[created] = msgId;
        conv.updates[created] = [];
    }
    const update = message.updateDataModel;
    if (update && typeof update.surfaceId === 'string' && conv.updates[update.surfaceId]) {
        conv.updates[update.surfaceId].push(normalisePath(update.path));
    }
}

/** Keep a version, dropping the oldest but one when there are too many. */
function keepVersion(conv: A2uiConversation, surfaceId: string, version: A2uiVersion) {
    const list = (conv.versions[surfaceId] ??= []);
    list.push(version);
    if (list.length > MAX_VERSIONS) list.splice(1, list.length - MAX_VERSIONS);
}

/** After an answer: a version of every surface it touched, and it owns the ones that still exist. */
function closeAnswer(conv: A2uiConversation, msgId: string, touched: readonly string[]) {
    for (const id of touched) {
        const surface = conv.state.surfaces[id];
        if (!surface || surface.deleted) {
            delete conv.owners[id];
            continue;
        }
        keepVersion(conv, id, { msgId, surface, updates: [...(conv.updates[id] ?? EMPTY_UPDATES)] });
        conv.owners[id] = msgId;
    }
}

/** Fold every answer's `a2ui` list of a conversation, in order. Pure. */
export function foldA2uiConversation(messages: readonly A2uiMessageHolder[]): A2uiConversation {
    const conv: A2uiConversation = { state: emptyA2uiState(), owners: {}, creators: {}, updates: {}, versions: {}, touched: {} };
    for (const msg of messages) {
        if (msg.role === 'user') continue;
        const list = a2uiListOf(msg);
        if (list.length === 0) continue;
        const msgId = msg.id ?? '';
        const touched: string[] = [];
        for (const message of list) {
            const id = surfaceIdOf(message);
            const before = id === null ? undefined : conv.state.surfaces[id];
            // One message at a time, so a surface's creator is known the moment it exists.
            conv.state = applyA2uiMessages(conv.state, [message]);
            noteMessage(conv, message, msgId);
            // Touched: the core made a new surface object (a message it skipped leaves the old one).
            if (id !== null && conv.state.surfaces[id] !== before && !touched.includes(id)) touched.push(id);
        }
        if (touched.length === 0) continue;
        const earlier = conv.touched[msgId] ?? [];
        conv.touched[msgId] = [...earlier, ...touched.filter(id => !earlier.includes(id))];
        closeAnswer(conv, msgId, touched);
    }
    return conv;
}

// Every message of a chat asks for the same fold: keep the last one while the answers' lists are the same arrays.
let cached: { keys: unknown[]; value: A2uiConversation } | null = null;

function foldKeys(messages: readonly A2uiMessageHolder[]): unknown[] {
    const keys: unknown[] = [];
    for (const msg of messages) {
        if (msg.role !== 'user' && Array.isArray(msg.a2ui) && msg.a2ui.length > 0) keys.push(msg.id, msg.a2ui);
    }
    return keys;
}

function sameKeys(a: unknown[], b: unknown[]): boolean {
    return a.length === b.length && a.every((k, i) => k === b[i]);
}

/** The conversation's surfaces, folded once for all the messages that draw them. */
export function a2uiConversationOf(messages: readonly A2uiMessageHolder[]): A2uiConversation {
    const keys = foldKeys(messages);
    if (cached && sameKeys(cached.keys, keys)) return cached.value;
    const value = foldA2uiConversation(messages);
    cached = { keys, value };
    return value;
}

/** The surfaces an answer shows live: the ones it last created or changed that still exist, in creation order. */
export function surfacesOwnedBy(conv: A2uiConversation, msgId: string | undefined): A2uiSurface[] {
    if (!msgId) return [];
    const out: A2uiSurface[] = [];
    for (const id of conv.state.order) {
        const surface = conv.state.surfaces[id];
        if (surface && !surface.deleted && conv.owners[id] === msgId) out.push(surface);
    }
    return out;
}

export function versionsOf(conv: A2uiConversation, surfaceId: string): readonly A2uiVersion[] {
    return conv.versions[surfaceId] ?? EMPTY_VERSIONS;
}

/**
 * Every surface an answer touched, where it shows: live (this answer is the latest to change it) or as a stub of
 * history. A surface the answer touched that left no version and no live card (made and removed in one go) is left out.
 */
export function placesOf(conv: A2uiConversation, msgId: string | undefined): A2uiPlace[] {
    if (!msgId) return [];
    const out: A2uiPlace[] = [];
    for (const surfaceId of conv.touched[msgId] ?? []) {
        const exists = surfaceId in conv.owners;
        const version = versionsOf(conv, surfaceId).find(v => v.msgId === msgId) ?? null;
        if (!exists && !version) continue;
        out.push({ surfaceId, live: conv.owners[surfaceId] === msgId, version, exists });
    }
    return out;
}

/** The paths the AI updated on a surface after it was created. */
export function updatesOf(conv: A2uiConversation, surfaceId: string): readonly string[] {
    return conv.updates[surfaceId] ?? EMPTY_UPDATES;
}

function stringsIn(value: unknown, into: string[]): string[] {
    if (typeof value === 'string') into.push(value);
    else if (Array.isArray(value)) value.forEach(v => stringsIn(v, into));
    else if (value && typeof value === 'object') Object.values(value).forEach(v => stringsIn(v, into));
    return into;
}

const PICTURE_COMPONENTS = new Set(['Image', 'Avatar']);

/**
 * The picture addresses a surface may show: every literal `url` of an Image or Avatar, and, when one of those is
 * bound to the data model, every string in the model (a template's items carry the addresses).
 */
function pictureUrlsOf(surface: A2uiSurface): string[] {
    const out: string[] = [];
    let bound = false;
    for (const component of Object.values(surface.components)) {
        if (!PICTURE_COMPONENTS.has(component.component) || component.url === undefined) continue;
        if (typeof component.url === 'string') out.push(component.url);
        else bound = true;
    }
    return bound ? stringsIn(surface.dataModel, out) : out;
}

/** The picture addresses of the surfaces an answer created or changed, as that answer left them. */
export function pictureUrlsTouchedBy(conv: A2uiConversation, msgId: string | undefined): string[] {
    if (!msgId) return [];
    const out: string[] = [];
    for (const surfaceId of conv.touched[msgId] ?? []) {
        const version = versionsOf(conv, surfaceId).find(v => v.msgId === msgId);
        if (version) out.push(...pictureUrlsOf(version.surface));
    }
    return out;
}
