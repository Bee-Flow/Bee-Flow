// @typecheck strict
/**
 * "You cannot grant a permission you don't hold" for a group's `roles` and
 * its `orgRole`: the checks PUT/POST /groups (./groupRoleRoutes.js) run before
 * a group is written, and the same rule for adding or removing a member.
 *
 * "Hold" is IN the group's organisation (auth/permissionGrants.mts): a right
 * that comes from a group of another organisation does not count.
 */

const userStore = require('../../stores/userStore');
const { resolvePermissionsByOrg, isOrgAdminForOrg, getOrgRolePermissions } = require('../permissions');
const orgRolePolicy = require('../orgRolePolicy');
const { groupGrants } = require('./groupAssignGuards');

/**
 * What the caller holds in organisation `orgId`. Holding 'all' there means
 * holding everything there.
 * @param {string | undefined} userId
 * @param {import('express').Request['session']} session
 * @param {string | null | undefined} orgId
 */
async function heldIn(userId, session, orgId) {
    const held = await resolvePermissionsByOrg(userId, session);
    return {
        all: held.holds('all', orgId),
        /** @param {string[]} perms */
        missing: (perms) => perms.filter((p) => !held.holds(p, orgId)),
    };
}

/**
 * The permissions an orgRole grants in organisation `orgId` (the legacy
 * 'admin' value is the org admin role).
 * @param {unknown} orgRole
 * @param {string | null | undefined} orgId
 * @returns {Promise<string[]>}
 */
async function orgRoleGrants(orgRole, orgId) {
    const role = orgRole === 'admin' ? 'org_admin' : String(orgRole);
    const byRole = await orgRolePolicy.resolveOrgRolePermissions(orgId || '', getOrgRolePermissions());
    return Array.isArray(byRole?.[role]) ? byRole[role] : [];
}

/**
 * "You cannot grant a permission you don't hold" — for ROLES.
 *
 * A group carries both a `permissions` array and a `roles` array, and
 * getUserPermissions expands the second into the first for every member
 * (permissions.js: group.roles → role.permissions, then a short-circuit to
 * ['all'] if the union contains 'all'). Only `permissions` was ever validated,
 * so a caller holding just `manage_users` could PUT {"roles":["admin"]} onto a
 * group in their own org — initDefaultRoles seeds role id 'admin' with
 * permissions ['all'], and roles are global, not org-scoped — then add
 * themselves to that group and come back holding the wildcard. That clears
 * requireAdmin, every requirePermission(...) gate and `admin_support` (Bee
 * Flow's own cross-tenant support inbox). Only requireSuperAdmin, which reads
 * users.role, still held.
 *
 * Only NEWLY ADDED role ids are validated: a group may already carry a role a
 * super-admin attached, and re-sending the unchanged array (which is what an
 * edit form does) must not lock an org admin out of editing that group.
 * Removing roles is always allowed.
 *
 * @param {{ userId: string | undefined, session: import('express').Request['session'], requested: unknown, existing?: string[], orgId: string | null | undefined }} opts
 *   `orgId`: the group's organisation, where the caller must hold what the roles grant
 * @returns {Promise<string|null>} an error message, or null when the change is allowed
 */
async function rejectUngrantableRoles({ userId, session, requested, existing = [], orgId }) {
    // Callers reject a non-array before they get here (invalidStringArrayField),
    // so this only guards direct/internal use: a non-array cannot be diffed
    // against `existing`, and no element of it can match a role id.
    if (!Array.isArray(requested)) return null;
    const have = new Set(Array.isArray(existing) ? existing : []);
    const added = requested.filter((r) => !have.has(r));
    if (added.length === 0) return null;

    const held = await heldIn(userId, session, orgId);
    if (held.all) return null;

    const allRoles = await userStore.getAllRoles();
    const roleMap = Object.fromEntries((allRoles || []).map((r) => [r.id, r]));

    /** @type {string[]} */
    const blocked = [];
    for (const rid of added) {
        const role = roleMap[rid];
        if (!role) {
            // An id with no role behind it grants nothing today, but roles are
            // global and a later role with that id would silently activate it.
            blocked.push(`${rid} (unknown role)`);
            continue;
        }
        const missing = held.missing(/** @type {string[]} */ (role.permissions || []));
        if (missing.length > 0) blocked.push(`${rid} (grants: ${missing.join(', ')})`);
    }
    if (blocked.length === 0) return null;
    return `Cannot assign roles that grant permissions you don't have: ${blocked.join('; ')}`;
}

/**
 * The same rule for a group's `orgRole`, which every member also acts as
 * (getUserPermissions resolves it in the group's organisation). A NEW value may
 * only name a role whose permissions the caller holds; an unchanged value and
 * clearing it are always allowed.
 *
 * @param {{ userId: string | undefined, session: import('express').Request['session'], requested: unknown, existing?: unknown, orgId: string | null | undefined }} opts
 * @returns {Promise<string|null>} an error message, or null when the change is allowed
 */
async function rejectUngrantableOrgRole({ userId, session, requested, existing, orgId }) {
    if (requested === undefined || requested === null || requested === '') return null;
    if (String(requested) === String(existing ?? '')) return null;
    const held = await heldIn(userId, session, orgId);
    if (held.all) return null;
    const role = requested === 'admin' ? 'org_admin' : String(requested);
    const missing = held.missing(await orgRoleGrants(role, orgId));
    if (missing.length === 0) return null;
    return `Cannot assign an organisation role that grants permissions you don't have: ${role} (grants: ${missing.join(', ')})`;
}

/**
 * The same rule for a group's MEMBERS: whoever joins a group receives what it
 * grants (its permissions, its roles' permissions, what its capability grants
 * imply, and its orgRole in the group's organisation), and whoever leaves it
 * loses that. Adding or removing a member takes org_admin or manage_users held
 * in the group's organisation; a caller who is neither an admin of that
 * organisation (isOrgAdminForOrg) nor a platform admin also needs to hold there
 * everything the group grants. A role id with no role behind it is refused (a
 * later role with that id would activate it).
 *
 * @param {import('express').Request} req
 * @param {Record<string, any>} group
 * @returns {Promise<string|null>} an error message, or null when the change is allowed
 */
async function rejectMembershipChange(req, group) {
    const orgId = group.organizationId || null;
    const held = await resolvePermissionsByOrg(req.session.user?.id, req.session);
    if (!orgId || !(held.holds('org_admin', orgId) || held.holds('manage_users', orgId))) {
        return 'Organisation admin access required to manage group members';
    }
    if (held.holds('all', orgId) || await isOrgAdminForOrg(req, orgId)) return null;
    const { perms, unknownRole } = groupGrants(group, (await userStore.getAllRoles()) || []);
    if (group.orgRole) for (const p of await orgRoleGrants(group.orgRole, orgId)) perms.add(p);
    const missing = [...perms].filter((p) => !held.holds(p, orgId));
    if (unknownRole) missing.push('(unknown role)');
    if (missing.length === 0) return null;
    return `Only an organisation admin can change the members of a group that grants permissions you don't have: ${missing.join(', ')}`;
}

module.exports = { rejectUngrantableRoles, rejectUngrantableOrgRole, rejectMembershipChange };
