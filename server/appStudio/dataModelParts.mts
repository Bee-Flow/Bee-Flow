/**
 * An app's data model as separate objects, so several people save it object by object, each with
 * its own revision (stores/studioApp/partRevisions.mts, keys prefixed `model:`):
 *
 *   model:table:<id>       one table (its fields, access, derive rules, source), without its recipe
 *   model:recipe:<id>      the recipe of the model table with that id (`tables[].recipe`)
 *   model:connector:<id>   one connection of the app (a source of data)
 *   model:measure:<id>     one measure (`measures[]`)
 *   model:access           the app's roles, the role mapping and the member list switch
 *
 * A kind that keeps its objects in a list on the model is one line in MODEL_LISTS (the list key
 * and the kind word); a kind kept as one key on the objects of such a list is one line in
 * MODEL_NESTED. Every other top-level key of the model stays as it is. A recipe is an object of
 * its own, so two builders change the recipes of two tables, or one the fields and the other the
 * recipe of one table, without refusing each other.
 *
 * Pure: no database, no I/O.
 */

import { partHash } from './definitionParts.mts';

type Obj = Record<string, unknown>;
export type ModelEdit = { part: string; content: unknown | null };
type Nested = { of: string; field: string };

export const MODEL_PREFIX = 'model:';
export const ACCESS_PART = 'model:access';
/** The kinds kept as a list of objects with an id on the model: kind -> list key. */
export const MODEL_LISTS: Readonly<Record<string, string>> = Object.freeze({ table: 'tables', connector: 'connectors', measure: 'measures' });
/** The kinds kept as one key of an object of a list kind: kind -> that list kind and the key. */
export const MODEL_NESTED: Readonly<Record<string, Nested>> = Object.freeze({ recipe: Object.freeze({ of: 'table', field: 'recipe' }) });
const ACCESS_KEYS = ['roles', 'roleMapping', 'directory'] as const;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The kind and id of a part key, or null for a key that names no data model object. */
export function parseModelPart(part: string): { kind: string; id: string | null } | null {
    if (part === ACCESS_PART) return { kind: 'access', id: null };
    if (!part.startsWith(MODEL_PREFIX)) return null;
    const rest = part.slice(MODEL_PREFIX.length);
    const colon = rest.indexOf(':');
    if (colon <= 0) return null;
    const kind = rest.slice(0, colon);
    const id = rest.slice(colon + 1);
    const known = Object.hasOwn(MODEL_LISTS, kind) || Object.hasOwn(MODEL_NESTED, kind);
    return known && id.length > 0 && id.length <= 120 ? { kind, id } : null;
}

/** The nested kinds that live on the objects of this list kind. */
const nestedOn = (kind: string): Array<[string, Nested]> => Object.entries(MODEL_NESTED).filter(([, n]) => n.of === kind);

export const isModelPart = (part: string): boolean => parseModelPart(part) !== null;

function accessOf(model: Obj): Obj {
    const out: Obj = {};
    for (const k of ACCESS_KEYS) if (model[k] !== undefined) out[k] = model[k];
    return out;
}

export function splitModel(model: unknown): Map<string, unknown> {
    const m = isObj(model) ? model : {};
    const parts = new Map<string, unknown>();
    parts.set(ACCESS_PART, accessOf(m));
    for (const [kind, key] of Object.entries(MODEL_LISTS)) {
        for (const o of Array.isArray(m[key]) ? m[key] as unknown[] : []) {
            if (!isObj(o) || typeof o.id !== 'string') continue;
            const own: Obj = { ...o };
            for (const [nested, n] of nestedOn(kind)) {
                if (own[n.field] === undefined) continue;
                parts.set(`${MODEL_PREFIX}${nested}:${o.id}`, own[n.field]);
                delete own[n.field];
            }
            parts.set(`${MODEL_PREFIX}${kind}:${o.id}`, own);
        }
    }
    return parts;
}

/** The model with these objects replaced or removed; a new object goes last in its list. */
function applyAccess(out: Obj, content: unknown): void {
    for (const k of ACCESS_KEYS) delete out[k];
    if (!isObj(content)) return;
    for (const k of ACCESS_KEYS) if (content[k] !== undefined) out[k] = content[k];
}

function applyListObject(out: Obj, kind: string, id: string, content: unknown): void {
    const key = MODEL_LISTS[kind];
    const list = Array.isArray(out[key]) ? [...out[key] as unknown[]] : [];
    const i = list.findIndex((o) => isObj(o) && o.id === id);
    if (content === null) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) {
        // What is nested on the object is an object of its own: an edit that does not name it keeps it.
        const kept: Obj = {};
        for (const [, n] of nestedOn(kind)) if ((list[i] as Obj)[n.field] !== undefined) kept[n.field] = (list[i] as Obj)[n.field];
        list[i] = { ...kept, ...(content as Obj), id };
    } else list.push({ ...(content as Obj), id });
    out[key] = list;
}

/** Set or remove the nested key on one object of its list; false when that object is not there. */
function applyNested(out: Obj, kind: string, id: string, content: unknown): boolean {
    const n = MODEL_NESTED[kind];
    const key = MODEL_LISTS[n.of];
    const list = Array.isArray(out[key]) ? [...out[key] as unknown[]] : [];
    const i = list.findIndex((o) => isObj(o) && o.id === id);
    if (i < 0) return content === null;
    const next: Obj = { ...(list[i] as Obj) };
    if (content === null) delete next[n.field];
    else next[n.field] = content;
    list[i] = next;
    out[key] = list;
    return true;
}

/** The model with these objects replaced or removed: the objects first, then what is nested on them. */
export function applyModelEdits(model: unknown, edits: ModelEdit[]): Obj {
    return applyModelEditsChecked(model, edits).model;
}

/**
 * applyModelEdits, and the parts of `edits` that name something nested on an object the model does
 * not have (the recipe of a table that is not there): those change nothing.
 */
export function applyModelEditsChecked(model: unknown, edits: ModelEdit[]): { model: Obj; orphans: string[] } {
    const out: Obj = { ...(isObj(model) ? model : {}) };
    const nested: Array<{ part: string; kind: string; id: string; content: unknown }> = [];
    for (const { part, content } of edits) {
        const at = parseModelPart(part);
        if (!at) continue;
        if (at.kind === 'access') applyAccess(out, content);
        else if (Object.hasOwn(MODEL_NESTED, at.kind)) nested.push({ part, kind: at.kind, id: at.id as string, content });
        else applyListObject(out, at.kind, at.id as string, content);
    }
    const orphans = nested.filter((e) => !applyNested(out, e.kind, e.id, e.content)).map((e) => e.part);
    return { model: out, orphans };
}

/** A table's fields by id (the key where a field has no id). */
function fieldsOf(table: unknown): Map<string, string> {
    const out = new Map<string, string>();
    const fields = isObj(table) && Array.isArray(table.fields) ? table.fields : [];
    for (const f of fields) {
        if (!isObj(f)) continue;
        const ref = typeof f.id === 'string' && f.id ? f.id : (typeof f.key === 'string' ? f.key : '');
        if (ref) out.set(ref, String(f.key || f.id));
    }
    return out;
}

const tableLabel = (t: Obj): string => String(t.name || t.key || t.id);

/** The fields of a table that are gone in the next version of it (by id, as the migration diffs them), by key. */
export function droppedFields(before: unknown, after: unknown): string[] {
    const now = fieldsOf(after);
    return [...fieldsOf(before)].filter(([ref]) => !now.has(ref)).map(([, key]) => key);
}

/**
 * What going from one model to the next removes together with its stored values: the tables that
 * are gone and the fields that are gone from a table that stays (the migration drops both, by id).
 */
export function droppedObjects(before: unknown, after: unknown): { tables: string[]; fields: string[] } {
    const tablesOf = (m: unknown): Map<string, Obj> => {
        const list = isObj(m) && Array.isArray(m.tables) ? m.tables : [];
        return new Map(list.filter((t): t is Obj => isObj(t) && typeof t.id === 'string').map((t) => [t.id as string, t]));
    };
    const now = tablesOf(after);
    const tables: string[] = [];
    const fields: string[] = [];
    for (const [id, t] of tablesOf(before)) {
        const next = now.get(id);
        if (!next) tables.push(tableLabel(t));
        else for (const key of droppedFields(t, next)) fields.push(`${tableLabel(next)}.${key}`);
    }
    return { tables, fields };
}

/** Every object of the model with its hash. */
export function modelPartHashes(model: unknown): Map<string, string> {
    const out = new Map<string, string>();
    for (const [part, content] of splitModel(model)) out.set(part, partHash(content));
    return out;
}
