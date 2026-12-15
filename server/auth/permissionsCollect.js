// @typecheck strict
// Store reads for both cached navigation and live, organisation-scoped decisions.
// Only import via the permissions barrel, which wires the store dependencies.
const { dep } = require('./permissionsDeps');
const { fallback } = require('../utils/bestEffort');
const { collectPermissionGrants } = require('./permissionGrants.mts');
const { OrgRoles, GROUP_GRANT_IMPLIED_PERMISSIONS, orgWideGrantImpliedPermissions, getOrgRolePermissions } = require('./permissionsCatalog');
const { isCustomRoleId } = require('../stores/orgRoleStore.mts');

/**
 * Every permission grant of `user`, tagged with the organisation it holds in
 * (auth/permissionGrants.mts), read from the stores. Store errors propagate.
 *
 * The orgRole permissions are the shipped defaults from config/orgRoles.json
 * with the organisation's own choices layered on top (auth/orgRolePolicy.js):
 * an org that has never touched its Roles screen resolves to the defaults.
 * Legacy accounts carry orgRole 'admin' instead of 'org_admin'; the role map
 * only knows 'org_admin', so the orgRole is normalised first.
 *
 * A group's orgRole is a fan-out shortcut ("everyone in this group also acts
 * as <role>"); it resolves in the GROUP's organisation, whose Roles screen
 * says what the role means there.
 *
 * A custom role id (`role_<uuid>`, as a main role or an additional one)
 * resolves through auth/orgRoleCatalog.mts, only in the organisation that
 * defined it. The additional roles come from userStore.getOrgRoleAssignmentsFor
 * (stores/orgRoleStore.mts); a store double without that method has none. Removing a member from a group invalidates
 * their cached permissions (invalidateAllPermissionCaches on group mutations,
 * the per-user invalidation when `users.groups` changes).
 *
 * @param {import('./permissionGrants.mts').GrantUser & { id?: unknown, groups?: unknown }} user  a userStore.getUser row
 * @returns {Promise<import('./permissionGrants.mts').PermissionGrant[]>}
 */
async function collectUserGrants(user, { freshRoles = false } = {}) {
    /** @type {typeof import('../stores/userStore')} */
    const userStore = dep('userStore');
    // user.groups may already be parsed to an array by getUser()
    /** @type {unknown[]} */
    let groupIds = [];
    if (Array.isArray(user.groups)) {
        groupIds = user.groups;
    } else {
        try { groupIds = JSON.parse(typeof user.groups === 'string' && user.groups ? user.groups : '[]'); } catch (err) { groupIds = fallback('permissionsResolve:groups-json', err, []); }
        if (!Array.isArray(groupIds)) groupIds = [];
    }

    // Resolve grants in membership order as before. A request from a member
    // of one group need not fetch every group's configuration in every tenant.
    const allGroups = await userStore.getAllGroups({ accessIds: groupIds });
    const roleIds = [user.role, ...allGroups.flatMap(g => Array.isArray(g?.roles) ? g.roles : [])];
    const allRoles = await userStore.getAllRoles({ accessIds: roleIds });

    /** @type {typeof import('./orgRolePolicy')} */
    const { resolveOrgRolePermissions, getOrgRoleOverrides } = dep('orgRolePolicy');
    /** @type {ReturnType<typeof import('./orgRoleCatalog.mts').freshRoleLookup> | null} */
    const fresh = freshRoles ? dep('orgRoleCatalog').freshRoleLookup() : null;
    const ORG_ROLE_DEFAULTS = getOrgRolePermissions();
    // Cached per org for a few seconds inside orgRolePolicy, and the flat
    // answer is itself behind the per-user permission cache, so a group in a
    // second org costs one extra config read at most.
    /** @type {Map<string, Record<string, string[]>>} */
    const permsForOrg = new Map();

    return collectPermissionGrants(user, {
        groupIds,
        allGroups,
        allRoles,
        impliedByCapability: GROUP_GRANT_IMPLIED_PERMISSIONS,
        normaliseOrgRole: (r) => {
            if (typeof r !== 'string' || !r) return null;
            return r === OrgRoles.LEGACY_ADMIN ? OrgRoles.ORG_ADMIN : r;
        },
        permsForRoleInOrg: async (role, orgId) => {
            if (fresh) return fresh.rolePermissionsInOrg(role, orgId);
            if (isCustomRoleId(role)) return dep('orgRoleCatalog').rolePermissionsInOrg(role, orgId);
            const key = String(orgId || '');
            let byRole = permsForOrg.get(key);
            if (!byRole) {
                byRole = await resolveOrgRolePermissions(key || null, ORG_ROLE_DEFAULTS);
                permsForOrg.set(key, byRole);
            }
            return (byRole && byRole[role]) || null;
        },
        // The org's "All members" grants of a group-scoped beta, only where
        // the org's Roles screen has not decided this role (precedence: see
        // orgWideGrantImpliedPermissions).
        orgWideGrants: async (orgId, orgRole) => {
            const overrides = fresh ? await fresh.getOverrides(String(orgId || '')) : await getOrgRoleOverrides(orgId ? String(orgId) : null);
            const roleDecided = !!orgRole && Object.prototype.hasOwnProperty.call(overrides, orgRole);
            return roleDecided ? [] : orgWideGrantImpliedPermissions(/** @type {string} */ (orgId));
        },
        extraRoles: async () => (typeof userStore.getOrgRoleAssignmentsFor === 'function'
            ? userStore.getOrgRoleAssignmentsFor(String(user.id || ''), groupIds)
            : []),
    });
}

module.exports = { collectUserGrants };
