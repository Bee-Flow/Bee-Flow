/**
 * The data model section of "What changes" in the check before publication (goLive/impact.mts
 * registerImpactSection, registered at boot in boot/lateBoundPorts.js): what changed since the
 * last publication in the parts of the data model that builders change object by object
 * (appStudio/dataModelParts.mts), named by those objects:
 *
 *   measure   a measure that is new, changed or removed (by its key)
 *   recipe    the recipe of a model table that is new, changed or removed
 *   access    access that gets wider, and only that: a new role, who gets which role, the
 *             organisation member list switched on, a table rule that lets a role reach more rows
 *             (accessFilter.resolveScope before and after), a row rule removed or changed, wider
 *             rights on a field that was there before, a new field or a new table that gives
 *             public visitors a right. A removed field or a narrower rule is no line here.
 *
 * Each line's id is the part key of the object (`model:measure:<id>`, `model:recipe:<table id>`,
 * `model:access`, `model:table:<id>`), so a reader can look up who changed it in the revisions of
 * the parts (GET /:id/data-model/parts). The second person who acknowledges them is the one of the
 * policy `block` (goLive/secondPerson.mts), not a review of its own.
 *
 * Every line carries a key with values (goLive/say.mts), naming tables, fields, measures and roles
 * by the names a person gave them. Pure.
 */

import { createRequire } from 'node:module';
import { ACCESS_PART, MODEL_PREFIX } from './dataModelParts.mts';
import { namesPublic, widerFields } from './ownerOnlyChanges.mts';
import { msg, say } from './goLive/say.mts';
import type { Msg, MsgValue } from './goLive/say.mts';

const nodeRequire = createRequire(import.meta.url);
const PUBLIC_ROLE = 'public';

type Obj = Record<string, unknown>;
type Area = 'measure' | 'recipe' | 'access';
type Kind = 'added' | 'removed' | 'changed';
export type ModelChange = { area: Area; id: string; change: Kind; text: string; msg?: Msg };

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
const listOf = (m: unknown, key: string): Obj[] => (isObj(m) && Array.isArray(m[key]) ? (m[key] as unknown[]).filter(isObj) : []);
const byId = (list: Obj[]): Map<string, Obj> => new Map(list.filter((o) => typeof o.id === 'string').map((o) => [o.id as string, o]));
const label = (o: Obj): string => String(o.name || o.key || o.id);

/** A line by key: its English text and the key with values. */
function said(area: Area, id: string, change: Kind, key: string, values: Record<string, MsgValue>): ModelChange {
    const words = say(key, values);
    return { area, id, change, text: words.text, msg: words.msg };
}
/** "New: …", "Changed: …", "Removed: …" with the part's name. */
const changeLine = (area: Area, id: string, change: Kind, thing: Msg): ModelChange => said(area, id, change, `studio_golive.change_${change}`, { thing });

function measureChanges(before: unknown, after: unknown): ModelChange[] {
    const was = byId(listOf(before, 'measures'));
    const now = byId(listOf(after, 'measures'));
    const out: ModelChange[] = [];
    for (const [id, m] of now) {
        const part = `${MODEL_PREFIX}measure:${id}`;
        const old = was.get(id);
        const thing = msg('studio_golive.thing_measure', { name: label(m) });
        if (!old) out.push(changeLine('measure', part, 'added', thing));
        else if (!same(old, m)) out.push(changeLine('measure', part, 'changed', thing));
    }
    for (const [id, m] of was) if (!now.has(id)) out.push(changeLine('measure', `${MODEL_PREFIX}measure:${id}`, 'removed', msg('studio_golive.thing_measure', { name: label(m) })));
    return out;
}

function recipeChanges(before: unknown, after: unknown): ModelChange[] {
    const was = byId(listOf(before, 'tables'));
    const out: ModelChange[] = [];
    for (const [id, t] of byId(listOf(after, 'tables'))) {
        const old = was.get(id)?.recipe;
        if (same(old, t.recipe)) continue;
        const part = `${MODEL_PREFIX}recipe:${id}`;
        const change: Kind = old === undefined ? 'added' : (t.recipe === undefined ? 'removed' : 'changed');
        out.push(changeLine('recipe', part, change, msg('studio_golive.thing_recipe', { table: label(t) })));
    }
    return out;
}

const VERBS = ['read', 'create', 'update', 'delete'] as const;
const SCOPE_RANK: Record<string, number> = { none: 0, own: 1, all: 2 };
/** How far a scope of accessFilter.resolveScope reaches: create answers a boolean, the others none < own < all. */
const reach = (v: unknown): number => (v === true ? 2 : v === false ? 0 : SCOPE_RANK[String(v)] ?? 0);

type ResolveScope = (table: unknown, role: string, verb: string) => unknown;
const resolveScope = (): ResolveScope => (nodeRequire('../core/dataEngine/accessFilter') as { resolveScope: ResolveScope }).resolveScope;

/** Every role a table's rules can name: the app's roles on both sides, the roles the rules name, and public visitors. */
function rolesOf(b: Obj, a: Obj, was: Obj, now: Obj): string[] {
    const named = (t: Obj): string[] => (isObj(t.access) && isObj(t.access.roles) ? Object.keys(t.access.roles) : []);
    const keys = [...listOf(b, 'roles'), ...listOf(a, 'roles')].map((r) => String(r.key));
    return [...new Set([...keys, ...named(was), ...named(now), PUBLIC_ROLE])].filter((r) => r && r !== 'owner');
}

const rowRules = (t: Obj): Obj => (isObj(t.access) && isObj(t.access.rowFilters) ? t.access.rowFilters : {});

/** Who a role is, by the label the model gives it; `app` is everyone only while the default mapping gives it and no role declares it. */
function whoOf(role: string, b: Obj, a: Obj): Msg {
    if (role === PUBLIC_ROLE) return msg('studio_golive.role_public');
    const r = [...listOf(a, 'roles'), ...listOf(b, 'roles')].find((x) => String(x.key) === role);
    const mapping = isObj(a.roleMapping) ? a.roleMapping : {};
    if (role === 'app' && !r && mapping.default === 'app') return msg('studio_golive.role_everyone');
    return msg('studio_golive.role_named', { name: r ? String(r.label || r.name || r.key) : role });
}

/** Per role, what it may now do with the table's rows that it could not before, and the row rules it lost or that changed. */
function widerRules(roles: string[], was: Obj, now: Obj, models: { b: Obj; a: Obj }): Msg[] {
    const scope = resolveScope();
    const out: Msg[] = [];
    const wasRules = rowRules(was);
    const nowRules = rowRules(now);
    for (const role of roles) {
        const verbs = VERBS.filter((v) => reach(scope(now, role, v)) > reach(scope(was, role, v)));
        const who = whoOf(role, models.b, models.a);
        if (verbs.length) out.push(msg('studio_golive.access_rows_wider', { who, verbs: verbs.map((v) => msg(`studio_golive.verb_${v}`)) }));
        if (Object.hasOwn(wasRules, role) && !Object.hasOwn(nowRules, role)) out.push(msg('studio_golive.access_rule_removed', { who }));
        else if (Object.hasOwn(wasRules, role) && !same(wasRules[role], nowRules[role])) out.push(msg('studio_golive.access_rule_changed', { who }));
    }
    return out;
}

/** Fields that are new in a table that stays and give public visitors a right. */
function newPublicFields(was: Obj, now: Obj): string[] {
    const had = new Set(listOf(was, 'fields').map((f) => String(f.id || f.key)));
    return listOf(now, 'fields').filter((f) => !had.has(String(f.id || f.key)) && namesPublic({ fields: [f] })).map(label);
}

/**
 * The access lines of one table that stays: rules that let a role reach more rows, row rules lost or
 * changed, fields that were there before and get wider rights, new fields public visitors may use.
 * A field that is removed, or a rule that gets narrower, is not access that gets wider.
 */
function tableAccessChanges(roles: string[], was: Obj, now: Obj, models: { b: Obj; a: Obj }): ModelChange[] {
    const id = `${MODEL_PREFIX}table:${String(now.id)}`;
    const table = label(now);
    const out: ModelChange[] = [];
    const rules = widerRules(roles, was, now, models);
    if (rules.length) out.push(said('access', id, 'changed', 'studio_golive.access_table_rules', { table, lines: rules.slice(0, 6) }));
    const wider = widerFields(was, now);
    if (wider.length) out.push(said('access', id, 'changed', 'studio_golive.access_wider_fields', { table, fields: wider.slice(0, 6).map(label) }));
    const open = newPublicFields(was, now);
    if (open.length) out.push(said('access', id, 'changed', 'studio_golive.access_public_fields', { table, fields: open.slice(0, 6) }));
    return out;
}

function accessChanges(before: unknown, after: unknown): ModelChange[] {
    const b = isObj(before) ? before : {};
    const a = isObj(after) ? after : {};
    const out: ModelChange[] = [];
    const roles = new Set(listOf(b, 'roles').map((r) => String(r.key)));
    for (const r of listOf(a, 'roles')) if (!roles.has(String(r.key))) out.push(changeLine('access', ACCESS_PART, 'added', msg('studio_golive.thing_role', { name: String(r.label || r.name || r.key) })));
    if (!same(b.roleMapping, a.roleMapping)) out.push(changeLine('access', ACCESS_PART, 'changed', msg('studio_golive.thing_role_mapping')));
    const members = (m: Obj): boolean => isObj(m.directory) && m.directory.orgMembers === true;
    if (!members(b) && members(a)) out.push(said('access', ACCESS_PART, 'changed', 'studio_golive.access_members', {}));
    const was = byId(listOf(b, 'tables'));
    for (const [id, t] of byId(listOf(a, 'tables'))) {
        const old = was.get(id);
        if (old) out.push(...tableAccessChanges(rolesOf(b, a, old, t), old, t, { b, a }));
        else if (namesPublic(t)) out.push(said('access', `${MODEL_PREFIX}table:${id}`, 'added', 'studio_golive.access_public_table', { table: label(t) }));
    }
    return out;
}

/** The data model section: measures, recipes and wider access since the last publication. */
export function dataModelSection(input: { publishedModel: unknown; model: unknown }): ModelChange[] {
    return [
        ...measureChanges(input.publishedModel, input.model),
        ...recipeChanges(input.publishedModel, input.model),
        ...accessChanges(input.publishedModel, input.model),
    ];
}
