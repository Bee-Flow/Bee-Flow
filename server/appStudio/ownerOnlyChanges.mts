/**
 * What an app builder may not change on their own, per part of the app: the reasons a builder's
 * change waits for the owner (stores/studioApp/pendingChanges.mts) instead of being saved.
 *
 * The owner's word is needed for whatever acts with the owner's credentials or reaches more people:
 *   - an action that runs an automation or uses a connection it did not use before (an app action
 *     runs acts-as-author, stores/studioApp/access.js); a step that uses a connection, runs an
 *     automation or sends mail and is new or changed (OWNER_STEPS); or that reaches more of the owner's things
 *     or new people: a knowledge base, a document, web search, an address to browse, a mail
 *     recipient it did not have (HELD_STEP_KEYS);
 *   - code: a React block whose source changes, a code step that is new or changed, a step with
 *     code in a recipe that is new or changed (writing code stays with app management; using a
 *     recipe that holds one does not wait);
 *   - access that gets wider: a screen or component shown to a role it was hidden from, a part that
 *     newly offers its data as a file to download (`exportable`), more people who may run an action
 *     that acts with the owner's credentials (however it is wired: ./ownerReach.mts, judged on the
 *     whole save in usecases/studioApps/saveParts.mts), a new or changed app role, public access, a
 *     table's access rules or wider column rights, a right for public visitors, the role mapping and
 *     the organisation member list;
 *   - the app's own switches: web search, browsing, the link hosts, the server scope; the app's code
 *     and its code components;
 *   - what runs by itself: the app's triggers and watchers;
 *   - a source or connection of the data model: a table's source, the model's connectors;
 *   - stored data: a table or a field that is removed goes with its values.
 * Screens, actions, the screen order, the look of the app and the rest of the data model
 * (new tables and fields, names, derive rules, recipes and measures) are the builder's own work.
 *
 * Pure: the parts come from appStudio/definitionParts.mts and appStudio/dataModelParts.mts.
 */

import { APP_PART, ACTION_PREFIX, SCREEN_PREFIX } from './definitionParts.mts';
import { droppedFields } from './dataModelParts.mts';
import { say } from './goLive/say.mts';
import type { Said } from './goLive/say.mts';

type Obj = Record<string, unknown>;
/** Every reason is a sentence by key (namespace studio_builders) with its English text: the editor shows it in the person's language. */
export type Reason = Said;

const PUBLIC_ROLE = 'public';
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const named = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
const list = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : null);

/** True when `after` reaches a role `before` did not (null = every role). */
function gains(before: string[] | null, after: string[] | null): boolean {
    if (before === null) return false;
    if (after === null) return true;
    return after.some((r) => !before.includes(r));
}

/** Every string under a key with this name, anywhere in `v`. */
function valuesOf(v: unknown, key: string, out: Set<string> = new Set()): Set<string> {
    if (Array.isArray(v)) for (const x of v) valuesOf(x, key, out);
    else if (isObj(v)) {
        for (const [k, x] of Object.entries(v)) {
            if (k === key && typeof x === 'string' && x) out.add(x);
            else valuesOf(x, key, out);
        }
    }
    return out;
}

/** Every object with an `id` under `v`, by id (the screen itself, its sections and components). */
function nodesById(v: unknown, out: Map<string, Obj> = new Map()): Map<string, Obj> {
    if (Array.isArray(v)) for (const x of v) nodesById(x, out);
    else if (isObj(v)) {
        if (typeof v.id === 'string') out.set(v.id, v);
        for (const x of Object.values(v)) nodesById(x, out);
    }
    return out;
}

const added = (before: unknown, after: unknown, key: string): string[] => {
    const had = valuesOf(before, key);
    return [...valuesOf(after, key)].filter((x) => !had.has(x));
};

/**
 * The values an action reaches the owner's things or people outside the app with, beyond its
 * automations and connections: a step key (on a step of `kind` only, where given) and what the
 * action does with it. A value the action did not hold before waits for the owner; `counted` keys
 * wait when the action holds the value more often than before (a second step that searches the web).
 */
// `says` names the sentence: studio_builders.reason_action_<says>.
type HeldKey = { key: string; kind?: string; counted?: boolean; says: string };
const HELD_STEP_KEYS: readonly HeldKey[] = [
    { key: 'code', kind: 'code', says: 'code' },
    // The language of a code step: moving it to TypeScript is a change of the code (appStudio/code/stepTypescript.mts).
    { key: 'language', kind: 'code', says: 'code' },
    { key: 'knowledgeBaseIds', says: 'knowledge' },
    { key: 'webSearch', counted: true, says: 'web' },
    { key: 'documentId', says: 'document' },
    { key: 'documentVersionId', says: 'document' },
    { key: 'templateDocumentId', says: 'document' },
    { key: 'url', kind: 'ai_browse', says: 'browse' },
    { key: 'allowedDomains', kind: 'ai_browse', says: 'browse' },
    { key: 'to', kind: 'send_email', says: 'mail' },
    { key: 'cc', kind: 'send_email', says: 'mail' },
    // The people a report is delivered to, and the screen it carries: both widen who receives what, in the owner's name.
    { key: 'recipients', kind: 'send_view', says: 'mail' },
    { key: 'screenId', kind: 'send_view', says: 'report' },
];

const blank = (x: unknown): boolean => x === undefined || x === null || x === false || x === '';

function countValue(value: unknown, out: Map<string, number>): void {
    for (const x of Array.isArray(value) ? value : [value]) {
        if (blank(x)) continue;
        const k = stable(x);
        out.set(k, (out.get(k) ?? 0) + 1);
    }
}

/** How often each value of `held.key` occurs under `v` (a list counts per entry; false and null do not count). */
function heldValues(v: unknown, held: HeldKey, out: Map<string, number> = new Map()): Map<string, number> {
    if (Array.isArray(v)) {
        for (const x of v) heldValues(x, held, out);
        return out;
    }
    if (!isObj(v)) return out;
    if (Object.hasOwn(v, held.key) && (!held.kind || v.kind === held.kind)) countValue(v[held.key], out);
    for (const x of Object.values(v)) heldValues(x, held, out);
    return out;
}

/** What each held kind of step gained: the new values, by the sentence that names them. */
function heldStepChanges(before: unknown, after: unknown): Map<string, string[]> {
    const says = new Map<string, string[]>();
    for (const held of HELD_STEP_KEYS) {
        const had = heldValues(before, held);
        for (const [value, n] of heldValues(after, held)) {
            const was = had.get(value) ?? 0;
            if (!(held.counted ? n > was : was === 0)) continue;
            const values = says.get(held.says) ?? [];
            // Code and a web search switch are said without their value (the card shows the change).
            if (held.says !== 'code' && held.says !== 'web') values.push(shownValue(JSON.parse(value) as unknown));
            says.set(held.says, values);
        }
    }
    return says;
}

/** A value as the owner reads it: the text of a fixed value, else its short JSON. */
function shownValue(v: unknown): string {
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    if (isObj(v) && v.kind === 'static' && (typeof v.value === 'string' || typeof v.value === 'number')) return String(v.value);
    return stable(v);
}

/**
 * Values in a sentence, each in quotes as plain text: a value the builder chose never reads as part
 * of the sentence around it (quotes inside it become plain ones, line breaks spaces).
 */
export function quotedValues(values: readonly string[], max = 5): string {
    const clean = [...new Set(values)].map((v) => `“${v.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().slice(0, 80)}”`);
    return clean.length > max ? `${clean.slice(0, max).join(', ')} (+${clean.length - max})` : clean.join(', ');
}

/** The reason by key, with the values it adds when there are any (the `_values` sentence names them). */
function withValues(key: string, vars: Record<string, string>, values: readonly string[]): Reason {
    return values.length ? say(`${key}_values`, { ...vars, values: quotedValues(values) }) : say(key, vars);
}

/**
 * The steps that act with the owner's things: one that uses a connection or runs an automation
 * (connectorId, automationId), and one that sends mail. Such a step that is new or changed in any
 * way (its request, its input mapping, its subject or body) waits for the owner, like a code step:
 * the step runs with the owner's stored credentials. Compared by content, so a step moved within
 * the action is no change.
 */
const OWNER_STEPS: ReadonlyArray<{ says: string; is: (step: Obj) => boolean }> = [
    // In this order: a step is said once, by the first that matches (a mail step names its connection too).
    { says: 'mail_step', is: (step) => step.kind === 'send_email' || step.kind === 'send_view' },
    { says: 'automation_step', is: (step) => typeof step.automationId === 'string' && step.automationId !== '' },
    { says: 'connection_step', is: (step) => typeof step.connectorId === 'string' && step.connectorId !== '' },
];

const LABEL_KEYS: ReadonlySet<string> = new Set(['name', 'label', 'description', 'note']);

/** Every step of the owner's kinds under `v`, counted by its kind and its content. */
function ownerSteps(v: unknown, out: Map<string, number> = new Map()): Map<string, number> {
    if (Array.isArray(v)) for (const x of v) ownerSteps(x, out);
    else if (isObj(v)) {
        const kind = OWNER_STEPS.find(({ is }) => is(v));
        if (kind) {
            // What the step does, without its words for people (a new name or note changes nothing it does).
            const doing = Object.fromEntries(Object.entries(v).filter(([key]) => !LABEL_KEYS.has(key)));
            const k = `${kind.says}\u0000${stable(doing)}`;
            out.set(k, (out.get(k) ?? 0) + 1);
        }
        for (const x of Object.values(v)) ownerSteps(x, out);
    }
    return out;
}

/** The kinds of the owner's steps that are new or changed in `after`. */
function ownerStepChanges(before: unknown, after: unknown): string[] {
    const had = ownerSteps(before);
    const says = new Set<string>();
    for (const [k, n] of ownerSteps(after)) if (n > (had.get(k) ?? 0)) says.add(k.slice(0, k.indexOf('\u0000')));
    return [...says];
}

function actionReasons(before: unknown, after: unknown, id: string): Reason[] {
    const name = named(isObj(after) && after.name ? after.name : id);
    const out: Reason[] = [];
    const automations = added(before, after, 'automationId');
    const connections = added(before, after, 'connectorId');
    const automation = automations.length > 0;
    const connection = connections.length > 0;
    if (automation) out.push(withValues('studio_builders.reason_action_automation', { name }, automations));
    if (connection) out.push(withValues('studio_builders.reason_action_connection', { name }, connections));
    const gained = heldStepChanges(before, after);
    const held = new Set(gained.keys());
    for (const [says, values] of gained) out.push(withValues(`studio_builders.reason_action_${says}`, { name }, values));
    // A changed step of the owner's kind, unless a reason above already names what it reaches.
    for (const says of ownerStepChanges(before, after)) {
        if ((says === 'automation_step' && automation) || (says === 'connection_step' && connection) || (says === 'mail_step' && (held.has('mail') || held.has('report')))) continue;
        out.push(say(`studio_builders.reason_action_${says}`, { name }));
    }
    return out;
}

const exportable = (n: Obj | undefined): boolean => isObj(n?.props) && (n.props as Obj).exportable === true; // offers its data as a file
const blockSource = (n: Obj | undefined): unknown => (isObj(n?.props) && isObj((n.props as Obj).block) ? ((n.props as Obj).block as Obj).source : undefined);
/** What the parts of a screen gained: parts shown to more people (and the roles), changed code, parts newly offering a download (the numbers they show leave the screen as a file). */
function screenGains(before: unknown, after: unknown): { wider: string[]; newRoles: Set<string>; code: boolean; exports: number } {
    const old = nodesById(before);
    const nodes = [...nodesById(after)];
    const wider: string[] = [];
    const newRoles = new Set<string>();
    const note = (was: string[] | null, now: string[] | null): void => { for (const r of now ?? []) if (was && !was.includes(r)) newRoles.add(r); };
    for (const [id, node] of nodes) {
        const was = old.get(id);
        if (was && gains(list(was.visibleToRoles), list(node.visibleToRoles)) && !wider.includes(id)) { wider.push(id); note(list(was.visibleToRoles), list(node.visibleToRoles)); }
    }
    const code = nodes.some(([id, node]) => node.type === 'react_block' && blockSource(node) !== blockSource(old.get(id)));
    const exports = nodes.filter(([id, node]) => exportable(node) && !exportable(old.get(id))).length;
    return { wider, newRoles, code, exports };
}

function screenReasons(before: unknown, after: unknown): Reason[] {
    const name = named(isObj(after) ? (after.name ?? after.id) : '');
    const out: Reason[] = [];
    const { wider, newRoles, code, exports } = screenGains(before, after);
    if (wider.length) out.push(wider.length === 1 ? say('studio_builders.reason_screen_wider_one', { name }) : say('studio_builders.reason_screen_wider', { name, count: wider.length }));
    // The roles that see more now, by name (a part shown to everyone is said by the sentence above).
    if (newRoles.size) out.push(say('studio_builders.reason_screen_roles', { name, values: quotedValues([...newRoles]) }));
    if (code) out.push(say('studio_builders.reason_screen_code', { name }));
    if (exports) out.push(exports === 1 ? say('studio_builders.reason_screen_export_one', { name }) : say('studio_builders.reason_screen_export', { name, count: exports }));
    return out;
}

/** The app-wide keys only the owner sets; a builder's change of one waits with studio_builders.reason_app_<key>. */
const OWNER_APP_KEYS: readonly string[] = ['publicAccess', 'roles', 'triggers', 'watchers', 'aiWebSearch', 'aiBrowsing', 'allowedLinkHosts', 'serverScope', 'code', 'codeComponents'];

/**
 * An app-wide value as the app reads it: left out, empty or off are one value (no roles, no
 * triggers, no public access), so a definition stored before the canonical shape (no `roles` key)
 * and the same one in that shape (`roles: []`) are no change.
 */
function appValue(v: unknown): unknown {
    if (v === null || v === undefined || v === false) return undefined;
    if (Array.isArray(v) && v.length === 0) return undefined;
    if (isObj(v) && Object.keys(v).length === 0) return undefined;
    return v;
}

function appReasons(before: unknown, after: unknown): Reason[] {
    const b = isObj(before) ? before : {};
    const a = isObj(after) ? after : {};
    return OWNER_APP_KEYS.filter((key) => stable(appValue(b[key])) !== stable(appValue(a[key]))).map((key) => say(`studio_builders.reason_app_${key}`));
}

/** Why a builder's change of this part of the definition waits for the owner, as sentences by key; empty when it may be saved. */
export function definitionPartSaid(part: string, before: unknown, after: unknown): Reason[] {
    if (after === null || after === undefined) {
        return part.startsWith(ACTION_PREFIX) || part.startsWith(SCREEN_PREFIX) ? [] : [say('studio_builders.reason_part_kept')];
    }
    if (part.startsWith(ACTION_PREFIX)) return actionReasons(before, after, part.slice(ACTION_PREFIX.length));
    if (part.startsWith(SCREEN_PREFIX)) return screenReasons(before, after);
    if (part === APP_PART) return appReasons(before, after);
    return [];
}

/** The same reasons in English (the tools, the logs, the audit). */
export function definitionPartReasons(part: string, before: unknown, after: unknown): string[] {
    return definitionPartSaid(part, before, after).map((r) => r.text);
}

function fieldWidens(before: unknown, after: unknown): boolean {
    const b = isObj(before) ? before : {};
    const a = isObj(after) ? after : {};
    return gains(list(b.read), list(a.read)) || gains(list(b.write) ?? list(b.read), list(a.write) ?? list(a.read));
}

/** True when the table, or one of its fields, gives public visitors a right. */
export function namesPublic(table: Obj): boolean {
    const access = isObj(table.access) ? table.access : {};
    if (isObj(access.roles) && Object.hasOwn(access.roles, PUBLIC_ROLE)) return true;
    const fields = Array.isArray(table.fields) ? table.fields.filter(isObj) : [];
    return fields.some((f) => isObj(f.access) && ['read', 'write'].some((k) => (list((f.access as Obj)[k]) || []).includes(PUBLIC_ROLE)));
}

/** The fields of `a` whose rights are wider than the same field in `b`. */
export function widerFields(b: Obj, a: Obj): Obj[] {
    const oldFields = Array.isArray(b.fields) ? b.fields.filter(isObj) : [];
    return (Array.isArray(a.fields) ? a.fields.filter(isObj) : []).filter((f) => {
        const old = oldFields.find((o) => (o.id && o.id === f.id) || o.key === f.key);
        return old && fieldWidens(old.access, f.access);
    });
}

function newTableReasons(a: Obj, table: string): Reason[] {
    const out: Reason[] = [];
    if (namesPublic(a)) out.push(say('studio_builders.reason_table_public', { table }));
    if (a.source !== undefined) out.push(say('studio_builders.reason_table_source_new', { table }));
    return out;
}

/** Fields by the names a person gave them, else their keys. */
function fieldNames(table: Obj, keys: string[]): string {
    const fields = Array.isArray(table.fields) ? table.fields.filter(isObj) : [];
    return keys.slice(0, 6).map((k) => {
        const f = fields.find((x) => x.key === k || x.id === k);
        return named(f?.name || f?.label || k);
    }).join(', ');
}

/** The name of a table as a person reads it. */
const tableName = (t: Obj): string => named(t.name || t.key);

function tableReasons(before: unknown, after: unknown): Reason[] {
    const a = isObj(after) ? after : {};
    const b = isObj(before) ? before : null;
    const table = tableName(a);
    // A table sent with its recipe: the recipe's own rule holds for it too.
    const out: Reason[] = a.recipe === undefined ? [] : recipeReasons(b ? b.recipe : undefined, a.recipe, table);
    if (!b) return [...out, ...newTableReasons(a, table)];
    if (stable(b.access) !== stable(a.access)) out.push(say('studio_builders.reason_table_access', { table }));
    const wider = widerFields(b, a);
    if (wider.length) out.push(say('studio_builders.reason_table_wider', { table, fields: fieldNames(a, wider.map((f) => String(f.key))) }));
    if (stable(b.source) !== stable(a.source)) out.push(say('studio_builders.reason_table_source', { table }));
    const gone = droppedFields(b, a);
    if (gone.length) out.push(say(gone.length === 1 ? 'studio_builders.reason_table_loses_one' : 'studio_builders.reason_table_loses', { table, fields: fieldNames(b, gone) }));
    // A field of a model table brings a column of loaded raw data to the roles that read it.
    const added = a.layer === 'model' ? newFieldKeys(b, a) : [];
    if (added.length) out.push(say('studio_builders.reason_model_fields', { table, fields: fieldNames(a, added) }));
    return out;
}

/** The keys of the fields `a` has and `b` had not. */
function newFieldKeys(b: Obj, a: Obj): string[] {
    const had = new Set((Array.isArray(b.fields) ? b.fields.filter(isObj) : []).map((f) => String(f.key)));
    return (Array.isArray(a.fields) ? a.fields.filter(isObj) : []).map((f) => String(f.key)).filter((k) => !had.has(k));
}

/**
 * A recipe that gets a step with code it did not have (new or changed): writing code stays with app
 * management, so it waits. Using a recipe that holds such a step, and changing its other steps, does not.
 */
function recipeReasons(before: unknown, after: unknown, table = ''): Reason[] {
    if (added(before, after, 'code').length) return [table ? say('studio_builders.reason_recipe_code', { table }) : say('studio_builders.reason_recipe_code_any')];
    // A recipe reads raw tables, which are the owner's alone: what it brings into a model table, and
    // so to the roles that read it, is the owner's call (a new recipe, or a step that changed).
    if (stable(before) !== stable(after) && readsRaw(after)) return [table ? say('studio_builders.reason_recipe_raw', { table }) : say('studio_builders.reason_recipe_raw_any')];
    return [];
}

/** True when a recipe reads a raw table: every recipe starts from one (`{ from }`). */
function readsRaw(recipe: unknown): boolean {
    const steps = isObj(recipe) && Array.isArray(recipe.steps) ? recipe.steps : [];
    return steps.some((s) => isObj(s) && s.from !== undefined);
}

function removedTableReasons(before: unknown): Reason[] {
    return isObj(before) ? [say('studio_builders.reason_table_removed', { table: tableName(before) })] : [];
}

/**
 * Why a builder's change of this data model object waits for the owner (the kinds are those of
 * appStudio/dataModelParts.mts); empty when it may be saved.
 */
export function dataModelPartSaid(kind: string, before: unknown, after: unknown): Reason[] {
    switch (kind) {
        case 'table': return after === null ? removedTableReasons(before) : tableReasons(before, after);
        case 'connector': return [say('studio_builders.reason_connection')];
        case 'access': return stable(before) === stable(after) ? [] : [say('studio_builders.reason_access')];
        case 'recipe': return after === null ? [] : recipeReasons(before, after);
        // A measure is the builder's own work, like a new table or field.
        default: return [];
    }
}

/** The same reasons in English (the tools, the logs, the audit). */
export function dataModelPartReasons(kind: string, before: unknown, after: unknown): string[] {
    return dataModelPartSaid(kind, before, after).map((r) => r.text);
}
