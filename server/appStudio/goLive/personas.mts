/**
 * Personas: who a test acts as. A persona is { key, label?, role? | groups?, attrs? }:
 *   key     its name (letters, digits, `-`, `_`), what a test says in `as: "persona:<key>"`
 *   role    a role of the app: the persona is a member of the test twin with that role
 *   groups  group ids of the organisation: the persona has no membership, and the role mapping of
 *           the data model (roleMapping.byGroup, then roleMapping.default) gives it its role
 *   attrs   what a row rule reads of the viewer (viewer.region, viewer.team): text, numbers, yes/no
 *
 * The role is never taken from the persona as given: the twin holds the persona as a member row
 * (studio_app_members) or not at all, and rlsGateway.resolveViewerRole reads it back the way it
 * reads a person who opens the app (membership, then group mapping, then the default). A persona
 * is nobody: its user id `persona:<key>` signs in nowhere and owns nothing outside the twin.
 */

import { createRequire } from 'node:module';
import { roleKeysOf } from './defWalk.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type Persona = { key: string; label?: string; role?: string; groups?: string[]; attrs?: Obj };
export type PersonaProblem = { error: string; key?: string; values?: Record<string, string | number> };

export const PERSONA_PREFIX = 'persona:';
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const GROUP_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
const ATTR_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
export const MAX_PERSONAS = 50;
const MAX_GROUPS = 20;
const MAX_ATTRS = 20;
/** What a row rule may not read from a persona's attributes: the viewer's own facts. */
const RESERVED_ATTRS: readonly string[] = Object.freeze(['id', 'role', 'organizationId', 'groups', 'userGroups']);

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const problem = (error: string, key: string, values: Record<string, string | number> = {}): PersonaProblem => ({ error, key: `studio_tests.${key}`, values });

/** The user id a persona acts under in the twin. */
export const personaUserId = (key: string): string => `${PERSONA_PREFIX}${key}`;

/** `as` of a test: a persona's key, the anonymous visitor of a public page, or nobody given (null). */
export function readAs(raw: unknown): { persona: string } | { public: true } | null | PersonaProblem {
    if (raw === undefined || raw === null || raw === '') return null;
    if (raw === 'public') return { public: true };
    if (typeof raw === 'string' && raw.startsWith(PERSONA_PREFIX) && KEY_RE.test(raw.slice(PERSONA_PREFIX.length))) return { persona: raw.slice(PERSONA_PREFIX.length) };
    return problem('A test acts as "persona:<name>" (a persona of the test data) or as "public" (a visitor of a public page).', 'err_as');
}

const absent = (v: unknown): boolean => v === undefined || v === null || v === '';

/** The persona's role: one of the app's, never the owner; nothing when it has none. */
function readRole(key: string, raw: unknown, roles: Set<string>): { role?: string } | PersonaProblem {
    if (absent(raw)) return {};
    if (typeof raw !== 'string' || !roles.has(raw)) return problem(`The persona "${key}" has a role the app does not have.`, 'err_persona_role', { name: key });
    if (raw === 'owner') return problem(`The persona "${key}" cannot be the owner: a test never acts as the owner.`, 'err_persona_owner', { name: key });
    return { role: raw };
}

/** The persona's groups: group ids of the organisation. */
function readGroups(key: string, raw: unknown): { groups?: string[] } | PersonaProblem {
    if (raw === undefined || raw === null) return {};
    if (!Array.isArray(raw) || raw.length > MAX_GROUPS || raw.some((g) => typeof g !== 'string' || !GROUP_RE.test(g))) {
        return problem(`The groups of the persona "${key}" are a list of at most ${MAX_GROUPS} group ids.`, 'err_persona_groups', { name: key, max: MAX_GROUPS });
    }
    return raw.length ? { groups: [...new Set(raw as string[])] } : {};
}

const attrValueOk = (v: unknown): boolean => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200)
    || (Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === 'string' && x.length <= 200));

/** What a row rule reads of the persona as the viewer. */
function readAttrs(key: string, raw: unknown): { attrs?: Obj } | PersonaProblem {
    if (raw === undefined || raw === null) return {};
    if (!isObject(raw) || Object.keys(raw).length > MAX_ATTRS) return problem(`The attributes of the persona "${key}" are at most ${MAX_ATTRS} names with a value.`, 'err_persona_attrs', { name: key, max: MAX_ATTRS });
    const attrs: Obj = {};
    for (const [k, v] of Object.entries(raw)) {
        if (!ATTR_RE.test(k) || RESERVED_ATTRS.includes(k)) return problem(`The persona "${key}" has an attribute "${k.slice(0, 40)}" a row rule cannot read.`, 'err_persona_attr', { name: key, attr: k.slice(0, 40) });
        if (!attrValueOk(v)) return problem(`The attribute "${k}" of the persona "${key}" is text, a number, yes or no, or a short list of texts.`, 'err_persona_attr_value', { name: key, attr: k });
        attrs[k] = v;
    }
    return Object.keys(attrs).length ? { attrs } : {};
}

function checkOne(raw: unknown, i: number, roles: Set<string>, seen: Set<string>): Persona | PersonaProblem {
    if (!isObject(raw)) return problem(`Persona ${i + 1} is not a persona.`, 'err_persona', { n: i + 1 });
    const name = typeof raw['key'] === 'string' ? (raw['key'] as string).trim() : '';
    if (!KEY_RE.test(name)) return problem(`Persona ${i + 1} needs a name of letters, digits, - and _ (at most 40).`, 'err_persona_key', { n: i + 1 });
    if (seen.has(name)) return problem(`The persona "${name}" is there twice.`, 'err_persona_twice', { name });
    seen.add(name);
    const role = readRole(name, raw.role, roles);
    if ('error' in role) return role;
    const groups = readGroups(name, raw.groups);
    if ('error' in groups) return groups;
    if (role.role && groups.groups) return problem(`The persona "${name}" has a role or groups, not both: with groups, the role mapping gives it its role.`, 'err_persona_both', { name });
    const attrs = readAttrs(name, raw.attrs);
    if ('error' in attrs) return attrs;
    const label = typeof raw.label === 'string' && raw.label.trim() ? { label: raw.label.trim().slice(0, 80) } : {};
    return { key: name, ...label, ...role, ...groups, ...attrs };
}

/** The personas of a test data set, checked against the roles of the app. */
export function checkPersonas(raw: unknown, def: unknown, model: unknown): { personas: Persona[] } | PersonaProblem {
    if (raw === undefined || raw === null) return { personas: [] };
    if (!Array.isArray(raw)) return problem('The personas are a list.', 'err_personas');
    if (raw.length > MAX_PERSONAS) return problem(`A test data set has at most ${MAX_PERSONAS} personas.`, 'err_personas_max', { max: MAX_PERSONAS });
    const roles = new Set(roleKeysOf(def, model));
    const seen = new Set<string>();
    const personas: Persona[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        const p = checkOne(raw[i], i, roles, seen);
        if ('error' in p) return p;
        personas.push(p);
    }
    return { personas };
}

// ── Into the twin ───────────────────────────────────────────────────────────

export type TwinRef = { id: string; userId: string; organizationId: string | null };
type Members = {
    listMembers: (appId: string, ownerId: string) => Promise<Array<{ userId?: string; user_id?: string }>>;
    addMember: (appId: string, ownerId: string, userId: string, role: string) => Promise<unknown>;
    removeMember: (appId: string, ownerId: string, userId: string) => Promise<unknown>;
};
const members = (): Members => nodeRequire('../../stores/studioAppDataStore') as Members;

/** The twin's members are exactly the personas with a role: the rest go, the rest come. */
export async function installPersonas(twin: TwinRef, personas: readonly Persona[], store: Members = members()): Promise<void> {
    const wanted = new Map(personas.filter((p) => p.role).map((p) => [personaUserId(p.key), String(p.role)]));
    for (const m of await store.listMembers(twin.id, twin.userId)) {
        const id = String(m.userId ?? m.user_id ?? '');
        if (id && !wanted.has(id)) await store.removeMember(twin.id, twin.userId, id);
    }
    for (const [id, role] of wanted) await store.addMember(twin.id, twin.userId, id, role);
}

export type Viewer = Obj & { id: string; role: string | null; organizationId: string | null };

type Resolve = (app: unknown, viewerId: string, model: unknown, audience: Obj) => Promise<string | null>;
const resolveRole: Resolve = (app, viewerId, model, audience) => (nodeRequire('../rlsGateway') as { resolveViewerRole: Resolve }).resolveViewerRole(app, viewerId, model, audience);

/**
 * The viewer a persona is in the twin: its id, the role the app gives it through the real route
 * (membership, group mapping, default), its groups and its attributes. A role of null: the app
 * gives this persona no access (as it would a person without a role).
 */
export async function personaViewer(twin: TwinRef, persona: Persona, model: unknown, resolve: Resolve = resolveRole): Promise<Viewer> {
    const id = personaUserId(persona.key);
    const groups = persona.groups ?? [];
    const role = await resolve(twin, id, model, { userGroups: groups });
    return { ...(persona.attrs ?? {}), id, role, organizationId: twin.organizationId, userGroups: groups, groups };
}
