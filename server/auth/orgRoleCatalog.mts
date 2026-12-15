/**
 * Organisation roles: what a role id means in one organisation.
 *
 * A role id is either
 *   - BUILT-IN: a key of config/orgRoles.json (org_admin, dpo, ...), whose permissions are the shipped defaults with
 *     the organisation's own choices on top (auth/orgRolePolicy.js); the legacy 'admin' is org_admin;
 *   - CUSTOM: `role_<uuid>`, a row of org_custom_roles (stores/orgRoleStore.mts) that holds ONLY in the organisation
 *     that defined it. Asked about in any other organisation it is unknown.
 * Anything else is unknown, and an unknown role grants nothing (rolePermissionsInOrg answers null: fail closed).
 *
 * What a custom role may hold: any catalogue permission (permissionsCatalog SYSTEM_PERMISSIONS) except the
 * FORBIDDEN_CUSTOM_PERMISSIONS. Those are the wildcard, the platform's own support inbox, and the role markers, which
 * other code reads as "this person IS an org admin / DPO / ...": org_admin in particular is decided from the main role
 * alone (permissionsOrgGates _evalOrgAdmin and the last-admin guard), so no custom or additional role may carry it.
 * The filter is applied when a custom role is READ, so a row written past the route's checks still grants nothing
 * forbidden.
 *
 * The custom roles of an organisation are memoised for 30 s and cleared by invalidateAllPermissionCaches on every
 * replica (auth/permissionsCache.js onInvalidateAll); the store's writes call that.
 *
 * permissionsCatalog is required at call time: it reads the permissions barrel's wiring when it loads.
 */

import { createRequire } from 'node:module';
import type { CustomRole } from '../stores/orgRoleStore.mts';
import { isCustomRoleId } from '../stores/orgRoleStore.mts';

const nodeRequire = createRequire(import.meta.url);

export { isCustomRoleId };

type PermissionsCatalog = {
    SYSTEM_PERMISSIONS: ReadonlyArray<{ id: string }>;
    getOrgRolePermissions: () => Record<string, string[]>;
};
type OrgRolePolicy = {
    resolveOrgRolePermissions: (orgId: string | null, defaults: Record<string, string[]>) => Promise<Record<string, string[]>>;
};
type RoleConfig = Record<string, { label?: string; permissions?: string[] }>;

const permissionsCatalog = (): PermissionsCatalog => nodeRequire('./permissionsCatalog') as PermissionsCatalog;

/** Never held by a custom role, and never by an ADDITIONAL role either through these ids. */
export const FORBIDDEN_CUSTOM_PERMISSIONS: ReadonlySet<string> = Object.freeze(new Set([
    'all', 'admin_support', 'org_admin', 'dpo', 'isms_auditor', 'agent_admin', 'agent_editor',
])) as ReadonlySet<string>;

/** The built-in role that is only ever a MAIN role. */
export const MAIN_ONLY_ROLE = 'org_admin';

/** The permissions a custom role may hold, in catalogue order. */
export function customGrantable(): string[] {
    const ids = permissionsCatalog().SYSTEM_PERMISSIONS.map((p) => p.id);
    return [...new Set(ids)].filter((id) => !FORBIDDEN_CUSTOM_PERMISSIONS.has(id));
}

/** `list` reduced to what a custom role may hold, in catalogue order. */
export function sanitizeCustomPermissions(list: unknown): string[] {
    const wanted = new Set(Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : []);
    return customGrantable().filter((id) => wanted.has(id));
}

function builtinConfig(): RoleConfig {
    return nodeRequire('../config/orgRoles.json') as RoleConfig;
}

/** The built-in role ids, in config order. */
export function builtinRoleIds(): string[] {
    return Object.keys(builtinConfig());
}

/** The role id as the resolver reads it: the legacy 'admin' is org_admin; empty and non-strings are no role. */
export function normaliseRoleId(roleId: unknown): string | null {
    if (typeof roleId !== 'string' || !roleId) return null;
    return roleId === 'admin' ? 'org_admin' : roleId;
}

export function isBuiltinRoleId(roleId: unknown): boolean {
    const id = normaliseRoleId(roleId);
    return !!id && Object.prototype.hasOwnProperty.call(builtinConfig(), id);
}

export interface OrgRoleCatalogDeps {
    listCustomRoles: (orgId: string) => Promise<CustomRole[]>;
    resolveBuiltin: (orgId: string | null) => Promise<Record<string, string[]>>;
    ttlMs?: number;
    now?: () => number;
}

export function createOrgRoleCatalog(deps: OrgRoleCatalogDeps) {
    const ttlMs = deps.ttlMs ?? 30_000;
    const now = deps.now ?? Date.now;
    const memo = new Map<string, { at: number; roles: CustomRole[] }>();

    /** The organisation's custom roles, memoised. Store errors propagate. */
    async function customRolesOf(orgId: unknown): Promise<CustomRole[]> {
        const key = typeof orgId === 'string' || typeof orgId === 'number' ? String(orgId) : '';
        if (!key) return [];
        const hit = memo.get(key);
        if (hit && now() - hit.at <= ttlMs) return hit.roles;
        const roles = await deps.listCustomRoles(key);
        memo.set(key, { at: now(), roles });
        return roles;
    }

    async function customRoleInOrg(roleId: string, orgId: unknown): Promise<CustomRole | null> {
        return (await customRolesOf(orgId)).find((r) => r.id === roleId) || null;
    }

    /**
     * The permissions `roleId` carries in organisation `orgId`, or null when it is no role there (unknown id, or a
     * custom role of another organisation).
     */
    async function rolePermissionsInOrg(roleId: unknown, orgId: unknown): Promise<string[] | null> {
        const id = normaliseRoleId(roleId);
        if (!id) return null;
        if (isCustomRoleId(id)) {
            const role = await customRoleInOrg(id, orgId);
            return role ? sanitizeCustomPermissions(role.permissions) : null;
        }
        if (!isBuiltinRoleId(id)) return null;
        const org = typeof orgId === 'string' && orgId ? orgId : null;
        const byRole = await deps.resolveBuiltin(org);
        return Array.isArray(byRole?.[id]) ? [...byRole[id]] : [];
    }

    /** A built-in role, or a custom role of `orgId`. */
    async function roleExistsInOrg(roleId: unknown, orgId: unknown): Promise<boolean> {
        const id = normaliseRoleId(roleId);
        if (!id) return false;
        if (isCustomRoleId(id)) return !!(await customRoleInOrg(id, orgId));
        return isBuiltinRoleId(id);
    }

    /** May `roleId` be an ADDITIONAL role in `orgId`: a built-in one other than org_admin, or a custom one of it. */
    async function isAssignableExtraRole(roleId: unknown, orgId: unknown): Promise<boolean> {
        const id = normaliseRoleId(roleId);
        if (!id || id === MAIN_ONLY_ROLE) return false;
        return roleExistsInOrg(id, orgId);
    }

    /** The name a person sees for `roleId` in `orgId`, or null when it is no role there. */
    async function labelOf(roleId: unknown, orgId: unknown): Promise<string | null> {
        const id = normaliseRoleId(roleId);
        if (!id) return null;
        if (isCustomRoleId(id)) return (await customRoleInOrg(id, orgId))?.label ?? null;
        if (!isBuiltinRoleId(id)) return null;
        return builtinConfig()[id]?.label || id;
    }

    /** Forget one organisation's custom roles, or every organisation's. */
    function invalidate(orgId?: string): void {
        if (orgId === undefined) memo.clear();
        else memo.delete(String(orgId));
    }

    return { customRolesOf, rolePermissionsInOrg, roleExistsInOrg, isAssignableExtraRole, labelOf, invalidate };
}

export type OrgRoleCatalog = ReturnType<typeof createOrgRoleCatalog>;

// ── The default instance ────────────────────────────────────────────────────

const listCustomRoles = (orgId: string) => (nodeRequire('../stores/orgRoleStore.mts') as typeof import('../stores/orgRoleStore.mts')).listCustomRoles(orgId);

/** A bounded lifetime for authorisation. Each organisation is read once
 * per decision, even when several groups or additional roles refer to it.
 * Never reuse a previous request's built-in policy or custom roles. */
export function freshRoleLookup() {
    const policy = nodeRequire('./orgRolePolicy') as typeof import('./orgRolePolicy.js');
    const overrides = new Map<string, Promise<Record<string, string[]>>>();
    const getOverrides = (id: string | null) => {
        const key = String(id || '');
        const read = overrides.get(key) ?? policy.readOrgRoleOverridesFresh(key);
        overrides.set(key, read);
        return read;
    };
    const local = createOrgRoleCatalog({
        listCustomRoles,
        resolveBuiltin: async (id) => policy.mergeRolePermissions(permissionsCatalog().getOrgRolePermissions(), await getOverrides(id)),
    });
    return { getOverrides, rolePermissionsInOrg: local.rolePermissionsInOrg };
}

const catalog = createOrgRoleCatalog({
    listCustomRoles,
    resolveBuiltin: (orgId) => (nodeRequire('./orgRolePolicy') as OrgRolePolicy)
        .resolveOrgRolePermissions(orgId, permissionsCatalog().getOrgRolePermissions()),
});

(nodeRequire('./permissionsCache') as { onInvalidateAll: (fn: () => void) => () => void }).onInvalidateAll(() => catalog.invalidate());

export const customRolesOf = catalog.customRolesOf;
export const rolePermissionsInOrg = catalog.rolePermissionsInOrg;
export const roleExistsInOrg = catalog.roleExistsInOrg;
export const isAssignableExtraRole = catalog.isAssignableExtraRole;
export const labelOf = catalog.labelOf;
export const invalidateOrgRoleCatalog = catalog.invalidate;
