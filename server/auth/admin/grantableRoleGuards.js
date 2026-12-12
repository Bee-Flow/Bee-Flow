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
const orgRoleCatalog = require('../orgRoleCatalog.mts');
const { isCustomRoleId } = require('../../stores/orgRoleStore.mts');
const { groupGrants } = require('./groupAssignGuards');
const { isValidMainRole, unknownMainRoleBody } = require('./orgCustomRoleRules.mts');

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
 * 'admin' value is the org admin role). A custom role grants what its
 * definition holds there (auth/orgRoleCatalog.mts), and nothing when it is
 * not a role of that organisation.
 * @param {unknown} orgRole
 * @param {string | null | undefined} orgId
 * @returns {Promise<string[]>}
 */
async function orgRoleGrants(orgRole, orgId) {
    const role = orgRole === 'admin' ? 'org_admin' : String(orgRole);
    if (isCustomRoleId(role)) return (await orgRoleCatalog.rolePermissionsInOrg(role, orgId || null)) || [];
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
 * The additional roles of `group` in its own organisation (stores/orgRoleStore.mts,
 * read through userStore as the permission resolver reads them).
 * @param {Record<string, any>} group
 * @param {string} orgId
 * @returns {Promise<string[]>}
 */
async function groupExtraRoles(group, orgId) {
    if (typeof userStore.getOrgRoleAssignmentsFor !== 'function') return [];
    const rows = await userStore.getOrgRoleAssignmentsFor(null, [group.id]);
    return rows.filter((r) => r.groupId === group.id && r.orgId === orgId).map((r) => r.roleId);
}

/**
 * The same rule for a group's MEMBERS: whoever joins a group receives what it
 * grants (its permissions, its roles' permissions, what its capability grants
 * imply, its orgRole and its additional roles in the group's organisation), and whoever leaves it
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
    for (const roleId of await groupExtraRoles(group, orgId)) {
        for (const p of await orgRoleGrants(roleId, orgId)) perms.add(p);
    }
    const missing = [...perms].filter((p) => !held.holds(p, orgId));
    if (unknownRole) missing.push('(unknown role)');
    if (missing.length === 0) return null;
    return `Only an organisation admin can change the members of a group that grants permissions you don't have: ${missing.join(', ')}`;
}

/**
 * The value check for a MAIN role written on a user (POST /users, PUT /users/:id): a changed value must be empty,
 * the legacy 'admin' / 'user', a built-in role or a custom role of `orgId` (the user's organisation after the
 * change), and a custom one only whose permissions the caller holds there. An unchanged value is not checked.
 * @param {import('express').Request} req
 * @param {{ requested: unknown, existing?: unknown, orgId: string | null | undefined }} change
 * @returns {Promise<{ status: number, body: { error: string, code: string } } | null>}
 */
async function mainOrgRoleRefusal(req, { requested, existing, orgId }) {
    if (requested === undefined || requested === null || String(requested) === String(existing ?? '')) return null;
    if (!(await isValidMainRole(requested, orgId || null))) return { status: 400, body: unknownMainRoleBody(requested) };
    if (!isCustomRoleId(requested)) return null;
    const error = await rejectUngrantableOrgRole({ userId: req.session.user?.id, session: req.session, requested, existing, orgId });
    return error ? { status: 403, body: { error, code: 'role_not_grantable' } } : null;
}

/**
 * A group's MAIN role on PUT /groups/:id: a changed value must be a role of the group's organisation after the
 * change (see mainOrgRoleRefusal), and a custom role of the organisation a platform admin moves the group out of is
 * not taken along: it becomes no role.
 * @param {{ groupId: string, orgRole: string | null | undefined, organizationId: string | null | undefined, moves: boolean }} change
 * @returns {Promise<{ refusal: { error: string, code: string } } | { orgRole: string | null | undefined }>}
 */
async function groupOrgRoleUpdate({ groupId, orgRole, organizationId, moves }) {
    if (orgRole === undefined && !moves) return { orgRole };
    const group = await userStore.getGroup(groupId);
    if (!group) return { orgRole };
    const fromOrg = group.organizationId || null;
    const toOrg = moves ? (organizationId || null) : fromOrg;
    const next = leavesCustomRoleBehind(group, orgRole, toOrg !== fromOrg) ? '' : orgRole;
    if (next === undefined || next === null || String(next) === String(group.orgRole ?? '')) return { orgRole: next };
    return (await isValidMainRole(next, toOrg)) ? { orgRole: next } : { refusal: unknownMainRoleBody(next) };
}

/**
 * Does a group that changes organisation keep a custom main role of the old one (the request leaves it as it is)?
 * @param {Record<string, any>} group @param {string | null | undefined} orgRole @param {boolean} orgChanges
 */
function leavesCustomRoleBehind(group, orgRole, orgChanges) {
    return orgChanges && (orgRole === undefined || orgRole === group.orgRole) && isCustomRoleId(group.orgRole);
}

module.exports = { rejectUngrantableRoles, rejectUngrantableOrgRole, rejectMembershipChange, mainOrgRoleRefusal, groupOrgRoleUpdate };
