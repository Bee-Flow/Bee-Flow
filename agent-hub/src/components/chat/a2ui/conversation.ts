/**
 * The A2UI surfaces of one conversation (shared core: @shared/a2ui). Every answer of the AI may carry an `a2ui` list
 * (SSE `a2ui`, stored on the answer); folded in order they give each surface's latest state. A surface is drawn under
 * the answer that created it; a later answer's updates change it there, and a deleted surface disappears.
 *
 * The data model a person sees is the AI's model with their own edits on top (two-way binding, ./localModel.ts). An
 * edit stands until the AI updates that part of the model: `updates` lists, per surface, every path the AI wrote.
 */
import { applyA2uiMessages, emptyA2uiState } from '@shared/a2ui/index.mjs';
import type { A2uiMessage, A2uiState, A2uiSurface } from '@shared/a2ui/index.mjs';

export interface A2uiConversation {
    state: A2uiState;
    /** surfaceId -> the id of the answer that created it. */
    owners: Record<string, string>;
    /** surfaceId -> the data-model paths the AI updated after creating it, in order ('' is the whole model). */
    updates: Record<string, string[]>;
}

interface A2uiMessageHolder {
    id?: string;
    role?: string;
    a2ui?: unknown;
}

const EMPTY_UPDATES: readonly string[] = Object.freeze([]);

/** The A2UI messages an answer carries, or an empty list. */
export function a2uiListOf(msg: A2uiMessageHolder | null | undefined): A2uiMessage[] {
    const list = msg?.a2ui;
    if (!Array.isArray(list)) return [];
    return list.filter((m): m is A2uiMessage => !!m && typeof m === 'object' && !Array.isArray(m));
}

/** '' for the whole model ('/' or no path), else the pointer as written. */
export function normalisePath(path: unknown): string {
    return typeof path !== 'string' || path === '/' ? '' : path;
}

function noteMessage(conv: A2uiConversation, message: A2uiMessage, msgId: string) {
    const created = message.createSurface?.surfaceId;
    if (typeof created === 'string' && !(created in conv.owners) && conv.state.surfaces[created]) {
        conv.owners[created] = msgId;
        conv.updates[created] = [];
    }
    const update = message.updateDataModel;
    if (update && typeof update.surfaceId === 'string' && conv.updates[update.surfaceId]) {
        conv.updates[update.surfaceId].push(normalisePath(update.path));
    }
}

/** Fold every answer's `a2ui` list of a conversation, in order. Pure. */
export function foldA2uiConversation(messages: readonly A2uiMessageHolder[]): A2uiConversation {
    const conv: A2uiConversation = { state: emptyA2uiState(), owners: {}, updates: {} };
    for (const msg of messages) {
        if (msg.role === 'user') continue;
        const list = a2uiListOf(msg);
        if (list.length === 0) continue;
        for (const message of list) {
            // One message at a time, so a surface's owner is known the moment it exists.
            conv.state = applyA2uiMessages(conv.state, [message]);
            noteMessage(conv, message, msg.id ?? '');
        }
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

/** The surfaces an answer shows: the ones it created that still exist, in the order they were created. */
export function surfacesOwnedBy(conv: A2uiConversation, msgId: string | undefined): A2uiSurface[] {
    if (!msgId) return [];
    const out: A2uiSurface[] = [];
    for (const id of conv.state.order) {
        const surface = conv.state.surfaces[id];
        if (surface && !surface.deleted && conv.owners[id] === msgId) out.push(surface);
    }
    return out;
}

/** The paths the AI updated on a surface after it was created. */
export function updatesOf(conv: A2uiConversation, surfaceId: string): readonly string[] {
    return conv.updates[surfaceId] ?? EMPTY_UPDATES;
}
