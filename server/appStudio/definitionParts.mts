/**
 * An app definition as separate parts, so several people save it part by part: each screen, each
 * action, the order of the screens, and the rest of the app (meta, theme, roles, triggers, ...).
 * A save names the parts it changes with the revision it started from, and only those parts are
 * compared (stores/studioApp/partRevisions.mts), so two builders on two screens never refuse each other.
 *
 *   splitDefinition   definition -> Map(part key -> content)
 *   joinDefinition    the parts -> definition (screens in the order part; a screen it does not
 *                     name goes last)
 *   applyPartEdits    a definition with some parts replaced or removed; a saved action gets a
 *                     stable id on every step (stepIds.mts), so its steps can be named across saves
 *   partHash          the fingerprint a revision is kept against
 *
 * Pure: no database, no I/O.
 */

import { createHash } from 'node:crypto';
import { seedStepIds } from './stepIds.mts';

export const APP_PART = 'app';
export const ORDER_PART = 'order';
export const SCREEN_PREFIX = 'screen:';
export const ACTION_PREFIX = 'action:';

type Obj = Record<string, unknown>;
export type PartEdit = { part: string; content: unknown | null };

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** True for a part key this module knows: app, order, screen:<id>, action:<id>. */
export function isPartKey(part: string): boolean {
    if (part === APP_PART || part === ORDER_PART) return true;
    for (const prefix of [SCREEN_PREFIX, ACTION_PREFIX]) {
        if (part.startsWith(prefix) && part.length > prefix.length && part.length <= prefix.length + 120) return true;
    }
    return false;
}

export function splitDefinition(def: unknown): Map<string, unknown> {
    const d = isObj(def) ? def : {};
    const parts = new Map<string, unknown>();
    const { screens, actions, ...rest } = d;
    parts.set(APP_PART, rest);
    const list = Array.isArray(screens) ? screens.filter(isObj) : [];
    parts.set(ORDER_PART, list.map((s) => String(s.id)));
    for (const s of list) parts.set(SCREEN_PREFIX + String(s.id), s);
    for (const [id, action] of Object.entries(isObj(actions) ? actions : {})) parts.set(ACTION_PREFIX + id, action);
    return parts;
}

export function joinDefinition(parts: Map<string, unknown>): Obj {
    const app = isObj(parts.get(APP_PART)) ? parts.get(APP_PART) as Obj : {};
    const named = Array.isArray(parts.get(ORDER_PART)) ? (parts.get(ORDER_PART) as unknown[]).map(String) : [];
    const screenIds = [...parts.keys()].filter((k) => k.startsWith(SCREEN_PREFIX)).map((k) => k.slice(SCREEN_PREFIX.length));
    const order = [...new Set(named.filter((id) => screenIds.includes(id))), ...screenIds.filter((id) => !named.includes(id))];
    const actions: Obj = {};
    for (const [k, v] of parts) if (k.startsWith(ACTION_PREFIX)) actions[k.slice(ACTION_PREFIX.length)] = v;
    return { ...app, screens: order.map((id) => parts.get(SCREEN_PREFIX + id)), actions };
}

/**
 * The definition with these parts replaced (`content`) or removed (`content: null`). A removed
 * screen leaves the order; a new screen goes where the edited order puts it, else last.
 */
export function applyPartEdits(def: unknown, edits: PartEdit[]): Obj {
    const parts = splitDefinition(def);
    for (const { part, content } of edits) {
        if (content === null) parts.delete(part);
        else if (part.startsWith(ACTION_PREFIX) && isObj(content)) {
            const action = structuredClone(content);
            seedStepIds(action, part.slice(ACTION_PREFIX.length));
            parts.set(part, action);
        } else parts.set(part, part.startsWith(SCREEN_PREFIX) && isObj(content) ? { ...content, id: part.slice(SCREEN_PREFIX.length) } : content);
    }
    if (!parts.has(APP_PART)) parts.set(APP_PART, {});
    return joinDefinition(parts);
}

/** A fingerprint of one part: the same content in any key order gives the same hash. */
export function partHash(content: unknown): string {
    const stable = JSON.stringify(content ?? null, (_k, v: unknown) => (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
    return createHash('sha256').update(stable).digest('hex').slice(0, 32);
}

/** Every part of a definition with its hash. */
export function partHashes(def: unknown): Map<string, string> {
    const out = new Map<string, string>();
    for (const [part, content] of splitDefinition(def)) out.set(part, partHash(content));
    return out;
}
