/**
 * Organisation roles as the admin routes handle them: the rules a custom role definition and a role assignment must
 * meet, and the shapes GET /auth/org-roles and GET /auth/org-roles/assignments answer with. The routes are in
 * ./orgCustomRoleRoutes.js (define, assign) and ./groupRoleRoutes.js (the list, and PUT /org-roles/:roleId).
 *
 * The rules:
 *   - a custom role holds only catalogue permissions a custom role may hold (auth/orgRoleCatalog.mts); a forbidden or
 *     unknown id in a request is refused, never dropped;
 *   - its name is not the name (or id) of a built-in role, whatever the case;
 *   - whoever defines or edits it holds, in that organisation, every permission it ADDS (a platform admin holds
 *     everything everywhere);
 *   - whoever hands out a role (main or additional) holds, in that organisation, every permission the role carries.
 *     An organisation admin of that organisation is not asked for the role MARKERS (dpo, isms_auditor, ...): those are
 *     the built-in role itself, which they assign as a main role too;
 *   - org_admin (and the legacy 'admin') is only ever a main role;
 *   - ORG_CUSTOM_ROLES_MAX custom roles per organisation and ORG_EXTRA_ROLES_MAX additional roles per user or group,
 *     0 = no limit.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import {
    FORBIDDEN_CUSTOM_PERMISSIONS, MAIN_ONLY_ROLE, customGrantable, isBuiltinRoleId, isCustomRoleId, normaliseRoleId,
    roleExistsInOrg, rolePermissionsInOrg, sanitizeCustomPermissions,
} from '../orgRoleCatalog.mts';
import type { CustomRole, RoleUsage } from '../../stores/orgRoleStore.mts';

const nodeRequire = createRequire(import.meta.url);

type HttpErrorClass = new (status: number, code: string, message: string, details?: unknown) => Error;
const { HttpError } = nodeRequire('../../shared/httpErrors') as { HttpError: HttpErrorClass };

type OrgRoleStoreModule = typeof import('../../stores/orgRoleStore.mts');
const roleStore = (): OrgRoleStoreModule => nodeRequire('../../stores/orgRoleStore.mts') as OrgRoleStoreModule;

interface CataloguePermission { id: string; name?: string; description?: string; group?: string }
const catalogue = (): readonly CataloguePermission[] =>
    (nodeRequire('../permissionsCatalog') as { SYSTEM_PERMISSIONS: readonly CataloguePermission[] }).SYSTEM_PERMISSIONS;

type RoleConfig = Record<string, { label?: string }>;
const builtinConfig = (): RoleConfig => nodeRequire('../../config/orgRoles.json') as RoleConfig;

/** What the caller holds, per organisation (auth/permissionGrants.mts resolvePermissionsByOrg). */
export interface Held { holds: (permission: string, orgId: string | null | undefined) => boolean }

export interface UserRow { id: string; displayName?: string | null; username?: string | null; organizationId?: string | null; orgRole?: string | null }
export interface GroupRow { id: string; name?: string | null; organizationId?: string | null; orgRole?: string | null }

// ── Limits ──────────────────────────────────────────────────────────────────

/** Custom roles one organisation may define; 0 = no limit. */
export function customRolesMax(): number {
    return envInt('ORG_CUSTOM_ROLES_MAX', 50, { min: 0 });
}

/** Additional roles one user or group may hold in an organisation; 0 = no limit. */
export function extraRolesMax(): number {
    return envInt('ORG_EXTRA_ROLES_MAX', 20, { min: 0 });
}

// ── A definition ────────────────────────────────────────────────────────────

/** The built-in role markers: an org admin hands these out with the built-in role they mark. */
const ROLE_MARKERS: ReadonlySet<string> = new Set([...FORBIDDEN_CUSTOM_PERMISSIONS].filter((p) => p !== 'all' && p !== 'admin_support'));

/** Refuse a name that is the name or id of a built-in role (any case). */
export function assertLabelFree(label: string): void {
    const key = label.trim().toLowerCase();
    for (const [id, def] of Object.entries(builtinConfig())) {
        if (key === id.toLowerCase() || key === String(def.label || '').trim().toLowerCase() || key === 'admin' || key === 'user') {
            throw new HttpError(400, 'label_reserved', 'A built-in role already has this name. Choose another name.');
        }
    }
}

/** Refuse a permission list with an id a custom role may not hold, or one the catalogue does not know. */
export function assertGrantablePermissions(list: readonly string[]): string[] {
    const grantable = new Set(customGrantable());
    const forbidden = list.filter((p) => FORBIDDEN_CUSTOM_PERMISSIONS.has(p));
    if (forbidden.length) {
        throw new HttpError(400, 'forbidden_permission', `A custom role cannot hold: ${forbidden.join(', ')}`, { permissions: forbidden });
    }
    const unknown = list.filter((p) => !grantable.has(p));
    if (unknown.length) {
        throw new HttpError(400, 'unknown_permission', `Unknown permission: ${unknown.slice(0, 10).join(', ')}`, { permissions: unknown.slice(0, 50) });
    }
    return sanitizeCustomPermissions(list);
}

/** Refuse when the caller does not hold every one of `permissions` in `orgId`. */
export function assertHoldsAll(held: Held, orgId: string, permissions: readonly string[]): void {
    const missing = permissions.filter((p) => !held.holds(p, orgId));
    if (missing.length) {
        throw new HttpError(403, 'permission_not_held', `You cannot give a role permissions you don't have yourself: ${missing.join(', ')}`, { permissions: missing });
    }
}

/** Refuse a role id that is a built-in one (definitions of built-in roles change through PUT /org-roles/:roleId). */
export function assertNotBuiltin(roleId: string): void {
    if (isBuiltinRoleId(roleId)) throw new HttpError(409, 'builtin_role', 'A built-in role cannot be renamed or deleted.');
}

/** Refuse a new custom role once the organisation has ORG_CUSTOM_ROLES_MAX of them. */
export async function assertRoomForCustomRole(orgId: string): Promise<void> {
    const max = customRolesMax();
    if (max > 0 && (await roleStore().listCustomRoles(orgId)).length >= max) {
        throw new HttpError(409, 'custom_role_limit', `An organisation can have at most ${max} custom roles.`, { max });
    }
}

/** A store refusal as the HTTP answer it means. */
export function storeRefusal(err: unknown): Error {
    const code = err && typeof err === 'object' ? (err as { code?: unknown; name?: unknown }) : {};
    if (code.name !== 'OrgRoleStoreError') return err instanceof Error ? err : new Error(String(err));
    const message = err instanceof Error ? err.message : 'Refused';
    switch (code.code) {
        case 'label_taken': return new HttpError(409, 'label_taken', message);
        case 'invalid_label': return new HttpError(400, 'invalid_label', message);
        case 'unknown_role': return new HttpError(400, 'unknown_org_role', message);
        case 'subject_not_in_org': return new HttpError(404, 'subject_not_found', message);
        default: return new HttpError(400, String(code.code || 'invalid_request'), message);
    }
}

/**
 * PUT /org-roles/:roleId on a custom role: `permissions` replaces the part of the role a built-in role's screen
 * shows (`editable`), the rest stays. Answers the new full list.
 */
export function mergeEditablePart(current: readonly string[], incoming: readonly string[], editable: readonly string[]): string[] {
    const editableSet = new Set(editable);
    const kept = current.filter((p) => !editableSet.has(p));
    return sanitizeCustomPermissions([...kept, ...incoming.filter((p) => editableSet.has(p))]);
}

/**
 * PUT /org-roles/:roleId for a custom role of `orgId`: the permissions the built-in roles' screen may change
 * (`editable`) become `permissions`, the rest of the role stays. The caller holds every permission it adds. Null
 * when `roleId` is no custom role (the route answers for built-in roles itself).
 */
export async function saveCustomRoleEditable(input: {
    orgId: string; roleId: string; permissions: readonly string[]; editable: readonly string[]; held: Held; actor: string | null;
}): Promise<{ id: string; permissions: string[]; role: ReturnType<typeof customRoleView> } | null> {
    const { orgId, roleId, held, actor } = input;
    if (!isCustomRoleId(roleId)) return null;
    const current = await roleStore().getCustomRole(orgId, roleId);
    if (!current) throw new HttpError(404, 'role_not_found', 'Role not found');
    const had = sanitizeCustomPermissions(current.permissions);
    const next = mergeEditablePart(had, input.permissions, input.editable);
    assertHoldsAll(held, orgId, next.filter((p) => !had.includes(p)));
    const role = await roleStore().updateCustomRole(orgId, roleId, { permissions: next });
    if (!role) throw new HttpError(404, 'role_not_found', 'Role not found');
    if (JSON.stringify(had) !== JSON.stringify(next)) {
        const userStore = nodeRequire('../../stores/userStore') as { logAccessAudit: (...args: unknown[]) => Promise<unknown> };
        await userStore.logAccessAudit('org_role.update', 'org_role', roleId, actor, { permissions: had }, { permissions: next }, orgId)
            .catch((e: unknown) => (nodeRequire('../../utils/bestEffort') as { bestEffort: (tag: string, e: unknown) => void }).bestEffort('orgCustomRole:audit', e));
    }
    const editable = new Set(input.editable);
    return { id: roleId, permissions: role.permissions.filter((p) => editable.has(p)), role: customRoleView(role) };
}

// ── An assignment ───────────────────────────────────────────────────────────

/** The distinct trimmed ids of a request, in their order. */
export function roleIdsOf(list: readonly string[]): string[] {
    const out: string[] = [];
    for (const raw of list) {
        const id = raw.trim();
        if (id && !out.includes(id)) out.push(id);
    }
    return out;
}

/** Refuse an additional-role list with a main-only role, a role of no such id in `orgId`, or too many roles. */
export async function assertAssignableExtraRoles(roleIds: readonly string[], orgId: string): Promise<void> {
    for (const id of roleIds) {
        if (normaliseRoleId(id) === MAIN_ONLY_ROLE) {
            throw new HttpError(400, 'main_only_role', 'Organisation Admin can only be a main role.', { roleId: id });
        }
        if (!(await roleExistsInOrg(id, orgId))) {
            throw new HttpError(400, 'unknown_org_role', `Unknown organisation role: ${id.slice(0, 64)}`, { roleId: id.slice(0, 64) });
        }
    }
    const max = extraRolesMax();
    if (max > 0 && roleIds.length > max) {
        throw new HttpError(400, 'extra_role_limit', `At most ${max} additional roles per user or group.`, { max });
    }
}

/**
 * The roles of `roleIds` that hand out a permission the caller does not hold in `orgId`, with what is missing.
 * `orgAdmin`: the caller administers `orgId`, so the built-in role markers are not asked for.
 */
export async function ungrantableRoles(held: Held, orgId: string, roleIds: readonly string[], orgAdmin: boolean): Promise<{ roleId: string; missing: string[] }[]> {
    if (held.holds('all', orgId)) return [];
    const out: { roleId: string; missing: string[] }[] = [];
    for (const roleId of roleIds) {
        const perms = (await rolePermissionsInOrg(roleId, orgId)) || [];
        const missing = perms.filter((p) => !held.holds(p, orgId) && !(orgAdmin && ROLE_MARKERS.has(p)));
        if (missing.length) out.push({ roleId, missing });
    }
    return out;
}

/** Refuse when a role of `roleIds` hands out a permission the caller does not hold in `orgId`. */
export async function assertGrantableRoles(held: Held, orgId: string, roleIds: readonly string[], orgAdmin: boolean): Promise<void> {
    const refused = await ungrantableRoles(held, orgId, roleIds, orgAdmin);
    if (refused.length) {
        const text = refused.map((r) => `${r.roleId} (grants: ${r.missing.join(', ')})`).join('; ');
        throw new HttpError(403, 'role_not_grantable', `Cannot assign roles that grant permissions you don't have: ${text}`, { roles: refused });
    }
}

/**
 * Is `value` a MAIN role (users.orgRole, groups.orgRole, an invitation's role) in `orgId`: empty, the legacy
 * 'admin' / 'user', a built-in role, or a custom role of that organisation.
 */
export async function isValidMainRole(value: unknown, orgId: string | null | undefined): Promise<boolean> {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value !== 'string') return false;
    if (value === 'admin' || value === 'user' || isBuiltinRoleId(value)) return true;
    if (isCustomRoleId(value)) return !!orgId && roleExistsInOrg(value, orgId);
    return false;
}

/** The refusal body for a main role that is no role of the organisation. */
export function unknownMainRoleBody(value: unknown): { error: string; code: 'unknown_org_role' } {
    return { error: `Unknown organisation role: ${String(value).slice(0, 64)}`, code: 'unknown_org_role' };
}

// ── What the routes answer ──────────────────────────────────────────────────

const NO_USAGE: RoleUsage = Object.freeze({ mainUsers: 0, mainGroups: 0, extraUsers: 0, extraGroups: 0, invitations: 0 });

/** A custom role as the routes send it. */
export function customRoleView(role: CustomRole, usage?: RoleUsage) {
    return {
        id: role.id,
        permissions: sanitizeCustomPermissions(role.permissions),
        custom: true as const,
        label: role.label,
        description: role.description,
        copiedFrom: role.copiedFrom,
        createdAt: role.createdAt,
        updatedAt: role.updatedAt,
        counts: { ...(usage || NO_USAGE) },
    };
}

/**
 * The catalogue permissions a custom role may hold, with their name and group, in catalogue order. `held`: whether
 * the caller holds it in `orgId` (a role can only be given what its editor holds), true without a caller.
 */
export function grantableCatalogue(caller?: Held | null, orgId?: string | null): { id: string; name: string; description: string; group: string; held: boolean }[] {
    const byId = new Map(catalogue().map((p) => [p.id, p]));
    return customGrantable().map((id) => {
        const p = byId.get(id);
        const held = !caller || !orgId || caller.holds(id, orgId);
        return { id, name: p?.name || id, description: p?.description || '', group: p?.group || 'other', held };
    });
}

/**
 * GET /auth/org-roles: the built-in rows (`mapping`, as before, now with `custom`, `label` and `counts`), then the
 * organisation's custom roles, the permissions a custom role may hold and the limits.
 */
export async function orgRolesListing(orgId: string | null, mapping: Record<string, string[]>, caller?: Held | null) {
    const usage: Record<string, RoleUsage> = orgId ? await roleStore().usageCounts(orgId) : {};
    const config = builtinConfig();
    const builtin = Object.entries(mapping).map(([id, permissions]) => ({
        id, permissions, custom: false as const, label: config[id]?.label || id, counts: { ...(usage[id] || NO_USAGE) },
    }));
    const custom = orgId ? (await roleStore().listCustomRoles(orgId)).map((r) => customRoleView(r, usage[r.id])) : [];
    return {
        roles: [...builtin, ...custom],
        customGrantable: grantableCatalogue(caller, orgId),
        limits: { customRoles: customRolesMax(), extraRoles: extraRolesMax() },
    };
}

interface Named { id: string; name: string }
interface RoleHolders { mainUsers: Named[]; mainGroups: Named[]; extraUsers: Named[]; extraGroups: Named[] }

/**
 * GET /auth/org-roles/assignments: per user and per group of `orgId` its additional roles, and per role who holds
 * it (main or additional). The legacy main role 'admin' is listed under org_admin.
 */
export async function assignmentsListing(orgId: string | null, users: readonly UserRow[], groups: readonly GroupRow[]) {
    const byRole: Record<string, RoleHolders> = {};
    if (!orgId) return { orgId: null, users: {}, groups: {}, byRole };
    const holders = (roleId: string): RoleHolders => (byRole[roleId] ||= { mainUsers: [], mainGroups: [], extraUsers: [], extraGroups: [] });
    const orgUsers = users.filter((u) => u.organizationId === orgId);
    const orgGroups = groups.filter((g) => g.organizationId === orgId);
    const userName = new Map(orgUsers.map((u) => [u.id, String(u.displayName || u.username || u.id)]));
    const groupName = new Map(orgGroups.map((g) => [g.id, String(g.name || g.id)]));
    const named = (names: Map<string, string>, id: string): Named => ({ id, name: names.get(id) || id });
    for (const u of orgUsers) {
        const main = normaliseRoleId(u.orgRole);
        if (main) holders(main).mainUsers.push(named(userName, u.id));
    }
    for (const g of orgGroups) {
        const main = normaliseRoleId(g.orgRole);
        if (main) holders(main).mainGroups.push(named(groupName, g.id));
    }
    const extra = await roleStore().assignmentsOfOrg(orgId);
    const users_ = Object.fromEntries(Object.entries(extra.users).filter(([id]) => userName.has(id)));
    const groups_ = Object.fromEntries(Object.entries(extra.groups).filter(([id]) => groupName.has(id)));
    for (const [userId, roleIds] of Object.entries(users_)) {
        for (const roleId of roleIds) holders(roleId).extraUsers.push(named(userName, userId));
    }
    for (const [groupId, roleIds] of Object.entries(groups_)) {
        for (const roleId of roleIds) holders(roleId).extraGroups.push(named(groupName, groupId));
    }
    return { orgId, users: users_, groups: groups_, byRole };
}

/**
 * The main role an invited person gets on arrival in `orgId`: the invitation's role, or Member when that is a custom
 * role the organisation no longer has (checked again here, not only when the invitation was made).
 */
export async function roleOnArrival(role: string, orgId: string): Promise<string> {
    if (!isCustomRoleId(role)) return role;
    return (await roleExistsInOrg(role, orgId)) ? role : 'member';
}
