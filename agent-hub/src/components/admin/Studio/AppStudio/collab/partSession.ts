// A document saved part by part (server: appStudio/definitionParts.mts and dataModelParts.mts).
// The session keeps, per part, the content and revision it last agreed on with the server (the
// base). A save sends only the parts whose content differs from their base, each with the
// revision of that base, so two people on two screens never refuse each other. Pure apart from
// the channel it is given; the editor hooks wrap it.
//
//   changes(doc)              the parts of doc that differ from the base
//   save(doc, current)        save them; a stale revision whose content is what we had heals by
//                             itself, a real conflict is answered per part while the other parts
//                             still go through
//   sync(doc, remote)         take what the server has for every part not edited here
//   resolve(conflict, keep)   after a conflict: take theirs, or keep mine on top of theirs
//   replacedIn(remote)        the parts this tab saved that someone saved again since

import type { DraftRead, HeldPart, PartConflict, PartRevisions, PartSave, PartSaveResult, StoredPart } from './collabApi';
import type { AppDefinition } from '../inspector/appDefinition';
import { mergeScreen } from './screenMerge';

type Obj = Record<string, unknown>;
export type PartEdit = { part: string; content: unknown };

/** How a document comes apart into parts and goes back together. */
export interface PartCodec<D> {
    split(doc: D): Map<string, unknown>;
    apply(doc: D, edits: PartEdit[]): D;
    /** Content for a part both sides changed that can be combined without asking (the screen order, a screen whose changes touch different components). */
    merge?(part: string, theirs: unknown, base: unknown, mine: unknown): unknown | undefined;
}

export interface PartChannel {
    save(saves: PartSave[]): Promise<PartSaveResult>;
    read(): Promise<RemoteDoc<unknown>>;
}

export interface RemoteDoc<D> { doc: D; parts: PartRevisions; version: number }

/** A part someone else changed, with what this tab has for it and what both started from. */
export interface OpenConflict extends PartConflict { mine: unknown; base?: unknown }

type Refused = Extract<PartSaveResult, { ok: false }>;
export type SessionSave<D> =
    | { ok: true; version: number; adopt: D | null; held: HeldPart[]; warnings: unknown[]; repairs: unknown[]; stale: boolean }
    | { ok: false; partConflicts: OpenConflict[]; version: number; adopt: D | null; held: HeldPart[]; error: string; stale: boolean }
    | Exclude<Refused, { conflicts: PartConflict[] }>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The same content in any key order: equal. */
function stableText(v: unknown): string {
    return JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
}
export const sameContent = (a: unknown, b: unknown): boolean => stableText(a) === stableText(b);

const MAX_ROUNDS = 3;

export class PartSession<D> {
    private base = new Map<string, unknown>();
    private revs = new Map<string, number>();
    /** The revision each part had when this tab saved it last. */
    private savedHere = new Map<string, number>();
    version = 0;

    constructor(private readonly codec: PartCodec<D>, private readonly channel: PartChannel) {}

    /**
     * Start from `saved` as what the server had, then bring `current` (saved plus whatever was
     * edited since) up to what the server has for every part not edited.
     */
    reseed(saved: D, remote: RemoteDoc<D>, current: D = saved): D {
        this.base = this.codec.split(saved);
        return this.sync(current, remote);
    }

    revisionOf(part: string): number { return this.revs.get(part) ?? 0; }

    changes(doc: D): PartSave[] {
        const now = this.codec.split(doc);
        const out: PartSave[] = [];
        for (const [part, content] of now) if (!this.base.has(part) || !sameContent(content, this.base.get(part))) out.push({ part, baseRevision: this.revisionOf(part), content });
        for (const part of this.base.keys()) if (!now.has(part)) out.push({ part, baseRevision: this.revisionOf(part), content: null });
        return out;
    }

    /**
     * Every part not edited here takes the server's content and revision; a part edited here keeps
     * its content and its base, so its save still meets a newer revision as a conflict.
     */
    sync(doc: D, remote: RemoteDoc<D>): D {
        const local = this.codec.split(doc);
        const theirs = this.codec.split(remote.doc);
        const takes: PartEdit[] = [];
        for (const part of new Set([...local.keys(), ...theirs.keys(), ...this.base.keys()])) {
            const mine = local.has(part) ? local.get(part) : null;
            const server = theirs.has(part) ? theirs.get(part) : null;
            const base = this.base.has(part) ? this.base.get(part) : null;
            const edited = !sameContent(mine, base);
            if (edited && !sameContent(mine, server)) {
                // Edited here: the server's revision is the one this edit starts from only while
                // the server still has what the edit started from; else its save meets a conflict.
                if (sameContent(base, server)) this.revs.set(part, remote.parts[part]?.revision ?? 0);
                continue;
            }
            if (!sameContent(mine, server)) takes.push({ part, content: server });
            this.agree(part, server, remote.parts[part]?.revision ?? 0);
        }
        this.version = remote.version;
        return takes.length ? this.codec.apply(doc, takes) : doc;
    }

    /**
     * The parts this tab saved that someone saved again since (their revision is newer), with who
     * did; each is said once. Called before sync(doc, remote): a part edited here since is left
     * out, as sync keeps this tab's edit (its save meets the other one as a conflict).
     */
    replacedIn(remote: RemoteDoc<unknown>, doc?: D): Array<{ part: string; by: string | null }> {
        const out: Array<{ part: string; by: string | null }> = [];
        const local = doc === undefined ? null : this.codec.split(doc);
        for (const [part, revision] of this.savedHere) {
            const now = remote.parts[part];
            if (!now || now.revision <= revision) continue;
            this.savedHere.delete(part);
            const editedHere = local !== null && !sameContent(local.has(part) ? local.get(part) : null, this.base.has(part) ? this.base.get(part) : null);
            if (!editedHere) out.push({ part, by: now.by });
        }
        return out;
    }

    /** After a conflict: take their content, or keep this tab's on top of their revision. */
    resolve(conflict: PartConflict, keep: 'theirs' | 'mine'): PartEdit | null {
        this.agree(conflict.part, conflict.content, conflict.revision);
        return keep === 'theirs' ? { part: conflict.part, content: conflict.content } : null;
    }

    async save(doc: D, current: () => D): Promise<SessionSave<D>> {
        const before = this.version;
        const sentParts = this.codec.split(doc);
        let saves = this.changes(doc);
        const open: OpenConflict[] = [];
        const adopted: PartEdit[] = [];
        const held: HeldPart[] = [];
        let notices: { warnings: unknown[]; repairs: unknown[] } = { warnings: [], repairs: [] };
        for (let round = 0; saves.length && round < MAX_ROUNDS; round++) {
            const res = await this.channel.save(saves);
            if (res.ok) {
                this.version = res.version;
                notices = { warnings: res.warnings, repairs: res.repairs };
                held.push(...this.recordHeld(res.held, saves));
                for (const stored of res.saved) this.savedHere.set(stored.part, stored.revision);
                adopted.push(...this.record([...res.saved, ...res.also], sentParts));
                saves = [];
                break;
            }
            if (!('conflicts' in res)) return res;
            if (typeof res.version === 'number') this.version = res.version;
            saves = this.afterConflict(res.conflicts, saves, open, sentParts);
        }
        if (saves.length) return { ok: false, error: 'The app is being saved by others right now. Try again.', status: 409 };
        const adopt = this.adoptInto(current(), sentParts, adopted);
        const stale = this.version > before + 1;
        if (open.length) return { ok: false, partConflicts: open, version: this.version, adopt, held, error: 'Someone else changed a part of this app.', stale };
        return { ok: true, version: this.version, adopt, held, ...notices, stale };
    }

    private agree(part: string, content: unknown, revision: number): void {
        if (content === null || content === undefined) this.base.delete(part);
        else this.base.set(part, content);
        this.revs.set(part, revision);
    }

    /** A held part is not applied, but it was sent: it is not sent again on the next save. */
    private recordHeld(list: HeldPart[], saves: PartSave[]): HeldPart[] {
        for (const h of list) {
            const sent = saves.find((s) => s.part === h.part);
            if (sent) {
                if (sent.content === null) this.base.delete(h.part);
                else this.base.set(h.part, sent.content);
            }
        }
        return list;
    }

    private record(stored: StoredPart[], sentParts: Map<string, unknown>): PartEdit[] {
        const takes: PartEdit[] = [];
        for (const s of stored) {
            this.agree(s.part, s.content, s.revision);
            const sent = sentParts.has(s.part) ? sentParts.get(s.part) : null;
            if (!sameContent(sent, s.content)) takes.push({ part: s.part, content: s.content });
        }
        return takes;
    }

    /** The heals, the merges and the real conflicts of a 409; the saves to send next. */
    private afterConflict(conflicts: PartConflict[], saves: PartSave[], open: OpenConflict[], sentParts: Map<string, unknown>): PartSave[] {
        const byPart = new Map(conflicts.map((c) => [c.part, c]));
        const next: PartSave[] = [];
        for (const s of saves) {
            const c = byPart.get(s.part);
            if (!c) { next.push(s); continue; }
            const base = this.base.has(s.part) ? this.base.get(s.part) : null;
            const merged = sameContent(c.content, base) ? s.content : this.codec.merge?.(s.part, c.content, base, s.content);
            if (merged === undefined) {
                open.push({ ...c, mine: sentParts.has(s.part) ? sentParts.get(s.part) : null, base });
                continue;
            }
            this.agree(s.part, c.content, c.revision);
            next.push({ part: s.part, baseRevision: c.revision, content: merged });
        }
        return next;
    }

    /** The current document with the server's content for every part it did not change since it was sent. */
    private adoptInto(doc: D, sentParts: Map<string, unknown>, takes: PartEdit[]): D | null {
        if (!takes.length) return null;
        const now = this.codec.split(doc);
        const safe = takes.filter((t) => sameContent(now.has(t.part) ? now.get(t.part) : null, sentParts.has(t.part) ? sentParts.get(t.part) : null));
        return safe.length ? this.codec.apply(doc, safe) : null;
    }
}

// ---- the app definition -----------------------------------------------------------------------

const APP_PART = 'app';
const ORDER_PART = 'order';
const SCREEN_PREFIX = 'screen:';
const ACTION_PREFIX = 'action:';

function splitDefinition(def: AppDefinition): Map<string, unknown> {
    const { screens, actions, ...rest } = (isObj(def) ? def : {}) as Obj;
    const parts = new Map<string, unknown>([[APP_PART, rest]]);
    const list = Array.isArray(screens) ? screens.filter(isObj) : [];
    parts.set(ORDER_PART, list.map((s) => String(s.id)));
    for (const s of list) parts.set(SCREEN_PREFIX + String(s.id), s);
    for (const [id, action] of Object.entries(isObj(actions) ? actions : {})) parts.set(ACTION_PREFIX + id, action);
    return parts;
}

function joinDefinition(parts: Map<string, unknown>): AppDefinition {
    const app = isObj(parts.get(APP_PART)) ? parts.get(APP_PART) as Obj : {};
    const named = Array.isArray(parts.get(ORDER_PART)) ? (parts.get(ORDER_PART) as unknown[]).map(String) : [];
    const ids = [...parts.keys()].filter((k) => k.startsWith(SCREEN_PREFIX)).map((k) => k.slice(SCREEN_PREFIX.length));
    const order = [...new Set(named.filter((id) => ids.includes(id))), ...ids.filter((id) => !named.includes(id))];
    const actions: Obj = {};
    for (const [k, v] of parts) if (k.startsWith(ACTION_PREFIX)) actions[k.slice(ACTION_PREFIX.length)] = v;
    return { ...app, screens: order.map((id) => parts.get(SCREEN_PREFIX + id)), actions } as AppDefinition;
}

/** Two people changed the screen order: theirs, with the screens added here and without the ones removed here. */
function mergeOrder(theirs: unknown, base: unknown, mine: unknown): string[] {
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
    const [t, b, m] = [list(theirs), list(base), list(mine)];
    const removed = new Set(b.filter((id) => !m.includes(id)));
    return [...t.filter((id) => !removed.has(id)), ...m.filter((id) => !b.includes(id) && !t.includes(id))];
}

export const definitionCodec: PartCodec<AppDefinition> = {
    split: splitDefinition,
    apply(def, edits) {
        const parts = splitDefinition(def);
        for (const { part, content } of edits) {
            if (content === null || content === undefined) parts.delete(part);
            else parts.set(part, content);
        }
        return joinDefinition(parts);
    },
    merge: (part, theirs, base, mine) => {
        if (part === ORDER_PART) return mergeOrder(theirs, base, mine);
        // Both changed one screen: merged without asking when the changes touch different components.
        if (part.startsWith(SCREEN_PREFIX) && theirs !== null && mine !== null && base !== null) return mergeScreen(theirs, base, mine);
        return undefined;
    },
};

/**
 * The words a person reads for a part key: the screen's name, the action's name. '' when the part
 * has no name here (a screen or action that is gone, or never got one): the caller says it plainly.
 */
export function definitionPartLabel(part: string, def: AppDefinition | null): { kind: 'app' | 'order' | 'screen' | 'action'; name: string } {
    if (part === APP_PART) return { kind: 'app', name: '' };
    if (part === ORDER_PART) return { kind: 'order', name: '' };
    const named = (v: unknown): string => (isObj(v) && typeof v.name === 'string' ? v.name.trim() : '');
    if (part.startsWith(SCREEN_PREFIX)) {
        const id = part.slice(SCREEN_PREFIX.length);
        const screens = Array.isArray(def?.screens) ? def.screens as unknown[] : [];
        return { kind: 'screen', name: named(screens.find((s) => isObj(s) && s.id === id)) };
    }
    const id = part.startsWith(ACTION_PREFIX) ? part.slice(ACTION_PREFIX.length) : part;
    const actions = isObj(def?.actions) ? def.actions as Obj : {};
    return { kind: 'action', name: Object.hasOwn(actions, id) ? named(actions[id]) : '' };
}

// ---- the data model -----------------------------------------------------------------------------

const MODEL_LISTS: Readonly<Record<string, string>> = { table: 'tables', connector: 'connectors', measure: 'measures' };
const MODEL_NESTED: Readonly<Record<string, { of: string; field: string }>> = { recipe: { of: 'table', field: 'recipe' } };
const ACCESS_PART = 'model:access';
const ACCESS_KEYS = ['roles', 'roleMapping', 'directory'];

function splitModel(model: Obj): Map<string, unknown> {
    const parts = new Map<string, unknown>();
    const access: Obj = {};
    for (const k of ACCESS_KEYS) if (model[k] !== undefined) access[k] = model[k];
    parts.set(ACCESS_PART, access);
    for (const [kind, key] of Object.entries(MODEL_LISTS)) {
        for (const o of Array.isArray(model[key]) ? model[key] as unknown[] : []) {
            if (!isObj(o) || typeof o.id !== 'string') continue;
            const own: Obj = { ...o };
            for (const [nested, n] of Object.entries(MODEL_NESTED)) {
                if (n.of !== kind || own[n.field] === undefined) continue;
                parts.set(`model:${nested}:${o.id}`, own[n.field]);
                delete own[n.field];
            }
            parts.set(`model:${kind}:${o.id}`, own);
        }
    }
    return parts;
}

function setInList(out: Obj, key: string, id: string, change: (prev: Obj | null) => Obj | null): void {
    const list = Array.isArray(out[key]) ? [...out[key] as unknown[]] : [];
    const i = list.findIndex((o) => isObj(o) && o.id === id);
    const next = change(i >= 0 ? list[i] as Obj : null);
    if (next === null) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = next;
    else list.push(next);
    out[key] = list;
}

/** The kind and id of a `model:<kind>:<id>` key (an id may hold a colon). */
function modelKey(part: string): { kind: string; id: string } | null {
    if (!part.startsWith('model:')) return null;
    const rest = part.slice('model:'.length);
    const colon = rest.indexOf(':');
    return colon > 0 ? { kind: rest.slice(0, colon), id: rest.slice(colon + 1) } : null;
}

function applyAccess(out: Obj, content: unknown): void {
    for (const k of ACCESS_KEYS) delete out[k];
    if (!isObj(content)) return;
    for (const k of ACCESS_KEYS) if (content[k] !== undefined) out[k] = content[k];
}

/** One object of a list kind; what is nested on it stays unless an edit of its own names it. */
function applyListEdit(out: Obj, kind: string, id: string, content: unknown): void {
    const nestedKeys = Object.values(MODEL_NESTED).filter((n) => n.of === kind).map((n) => n.field);
    setInList(out, MODEL_LISTS[kind], id, (prev) => {
        if (!isObj(content)) return null;
        const kept: Obj = {};
        for (const f of nestedKeys) if (prev?.[f] !== undefined) kept[f] = prev[f];
        return { ...kept, ...content, id };
    });
}

function applyNestedEdit(out: Obj, kind: string, id: string, content: unknown): void {
    const n = MODEL_NESTED[kind];
    setInList(out, MODEL_LISTS[n.of], id, (prev) => {
        if (!prev) return null;
        const next: Obj = { ...prev };
        if (content === null || content === undefined) delete next[n.field];
        else next[n.field] = content;
        return next;
    });
}

export const modelCodec: PartCodec<Obj> = {
    split: splitModel,
    apply(model, edits) {
        const out: Obj = { ...model };
        const nested: Array<PartEdit & { kind: string; id: string }> = [];
        for (const e of edits) {
            if (e.part === ACCESS_PART) { applyAccess(out, e.content); continue; }
            const at = modelKey(e.part);
            if (at && MODEL_NESTED[at.kind]) nested.push({ ...e, ...at });
            else if (at && MODEL_LISTS[at.kind]) applyListEdit(out, at.kind, at.id, e.content);
        }
        for (const e of nested) applyNestedEdit(out, e.kind, e.id, e.content);
        return out;
    },
};

/** A draft read as the remote side of a session. */
export const remoteOfDraft = (d: DraftRead): RemoteDoc<AppDefinition> => ({ doc: d.definition, parts: d.parts, version: Number(d.version) || 0 });
