// @typecheck strict
/**
 * Admin Routes — the organisation's own roles and who holds which role.
 *
 *   POST   /org-roles                  define a custom role (optionally a copy of another role)
 *   PATCH  /org-roles/:roleId          rename, describe or re-permission a custom role
 *   DELETE /org-roles/:roleId          delete a custom role nobody holds (409 role_in_use otherwise)
 *   GET    /org-roles/assignments      per user and group its additional roles, per role who holds it
 *   PUT    /users/:id/org-roles        the additional roles of a user, in the user's organisation
 *   PUT    /groups/:id/org-roles       the additional roles of a group, in the group's organisation
 *
 * GET /org-roles and PUT /org-roles/:roleId (built-in and custom) stay in ./groupRoleRoutes.js.
 *
 * Gates: a definition is the caller's own organisation's (requirePrimaryOrgAdmin; a platform admin names one with
 * ?orgId). A user's roles take the gate that edits that user (requireOrgAdminForUser); a group's take org_admin or
 * manage_users held in the group's organisation, the gate that edits that group. Every lookup is keyed by that
 * organisation. The rules a definition and an assignment meet are in ./orgCustomRoleRules.mts.
 */

const express = require('express');
const router = express.Router();

const userStore = require('../../stores/userStore');
const orgRoleStore = require('../../stores/orgRoleStore.mts');
const { normaliseRoleId, roleExistsInOrg, rolePermissionsInOrg, sanitizeCustomPermissions } = require('../orgRoleCatalog.mts');
const { requireAuth, requireAdmin, requirePrimaryOrgAdmin, resolvePermissionsByOrg, resolveChosenOrgId } = require('../permissions');
const { requireOrgAdminForUser, isOrgAdminForOrg } = require('./orgAdminGuards');
const { validate } = require('../../core/http/validate');
const { HttpError } = require('../../core/http/errors');
const { z } = require('../../utils/zod');
const { worded } = require('../../core/http/schemaParts');
const { fallback } = require('../../utils/bestEffort');
const rules = require('./orgCustomRoleRules.mts');

const NAME_TEXT = 'A role needs a name.';
const RoleLabel = worded(NAME_TEXT).trim().min(1, NAME_TEXT).max(100, 'A role name is at most 100 characters.');
const RoleDescription = worded('A description must be text.').max(1000, 'A description is at most 1000 characters.');
const ROLE_ID_TEXT = 'A role id must be text.';
const RoleId = worded(ROLE_ID_TEXT).trim().min(1, ROLE_ID_TEXT).max(64, 'That role id is too long.');
const PermissionIds = z.array(worded('A permission id must be text.').max(100, 'That permission id is too long.'), { error: 'permissions must be a list of permission ids' })
    .max(500, 'Too many permissions.');

const CreateOrgRoleBody = z.object({
    label: RoleLabel,
    description: RoleDescription.optional(),
    permissions: PermissionIds.optional(),
    copyOf: RoleId.optional(),
}).strict();

const UpdateOrgRoleBody = z.object({
    label: RoleLabel.optional(),
    description: RoleDescription.optional(),
    permissions: PermissionIds.optional(),
}).strict();

const SubjectRolesBody = z.object({
    roleIds: z.array(RoleId, { error: 'roleIds must be a list of role ids' }).max(200, 'Too many roles.'),
}).strict();

/** @param {import('express').Request} req */
const actorOf = (req) => req.session.user?.id || null;

/** @param {import('express').Request} req */
const heldBy = (req) => resolvePermissionsByOrg(req.session.user?.id, req.session);

/**
 * The organisation requirePrimaryOrgAdmin chose.
 * @param {import('express').Request} req
 * @returns {string}
 */
const primaryOrg = (req) => /** @type {string} */ (req.primaryOrgId);

/**
 * @template T
 * @param {Promise<T>} p
 * @returns {Promise<T>}
 */
async function storeCall(p) {
    try { return await p; } catch (err) { throw rules.storeRefusal(err); }
}

/**
 * An audit row of the caller's change; a failed write never undoes the change it records.
 * @param {import('express').Request} req
 * @param {string} action
 * @param {{ type: string, id: string, orgId: string }} target
 * @param {unknown} before
 * @param {unknown} after
 */
async function audit(req, action, target, before, after) {
    await userStore.logAccessAudit(action, target.type, target.id, actorOf(req), before, after, target.orgId)
        .catch((/** @type {unknown} */ e) => fallback('orgCustomRole:audit', e, null));
}

// ── Definitions ─────────────────────────────────────────────────────────────

router.post('/org-roles', requirePrimaryOrgAdmin(), validate({ body: CreateOrgRoleBody }), async (req, res) => {
    const orgId = primaryOrg(req);
    /** @type {{ label: string, description?: string, permissions?: string[], copyOf?: string }} */
    const { label, description, permissions, copyOf } = req.body;
    rules.assertLabelFree(label);
    if (copyOf !== undefined && !(await roleExistsInOrg(copyOf, orgId))) {
        throw new HttpError(400, 'unknown_org_role', `Unknown organisation role: ${copyOf.slice(0, 64)}`);
    }
    /** @type {string[]} */
    let wanted = [];
    if (permissions !== undefined) wanted = rules.assertGrantablePermissions(permissions);
    else if (copyOf !== undefined) wanted = sanitizeCustomPermissions(await rolePermissionsInOrg(copyOf, orgId));
    rules.assertHoldsAll(await heldBy(req), orgId, wanted);
    await rules.assertRoomForCustomRole(orgId);

    const role = await storeCall(orgRoleStore.createCustomRole({
        orgId, label, description: description || '', permissions: wanted,
        copiedFrom: copyOf !== undefined ? normaliseRoleId(copyOf) : null, createdBy: actorOf(req),
    }));
    await audit(req, 'org_role.create', { type: 'org_role', id: role.id, orgId }, null,
        { label: role.label, description: role.description, permissions: role.permissions, copiedFrom: role.copiedFrom });
    res.status(201).json({ role: rules.customRoleView(role) });
});

router.patch('/org-roles/:roleId', requirePrimaryOrgAdmin(), validate({ body: UpdateOrgRoleBody }), async (/** @type {import('express').Request<{ roleId: string }>} */ req, res) => {
    const orgId = primaryOrg(req);
    const roleId = String(req.params.roleId || '');
    rules.assertNotBuiltin(roleId);
    const current = await orgRoleStore.getCustomRole(orgId, roleId);
    if (!current) throw new HttpError(404, 'role_not_found', 'Role not found');

    /** @type {{ label?: string, description?: string, permissions?: string[] }} */
    const body = req.body;
    /** @type {{ label?: string, description?: string, permissions?: string[] }} */
    const patch = {};
    if (body.label !== undefined) {
        rules.assertLabelFree(body.label);
        patch.label = body.label;
    }
    if (body.description !== undefined) patch.description = body.description;
    if (body.permissions !== undefined) {
        const next = rules.assertGrantablePermissions(body.permissions);
        const had = new Set(sanitizeCustomPermissions(current.permissions));
        rules.assertHoldsAll(await heldBy(req), orgId, next.filter((p) => !had.has(p)));
        patch.permissions = next;
    }

    const role = await storeCall(orgRoleStore.updateCustomRole(orgId, roleId, patch));
    if (!role) throw new HttpError(404, 'role_not_found', 'Role not found');
    /** @type {Record<string, unknown>} */
    const before = {};
    /** @type {Record<string, unknown>} */
    const after = {};
    for (const field of /** @type {const} */ (['label', 'description', 'permissions'])) {
        if (JSON.stringify(current[field]) === JSON.stringify(role[field])) continue;
        before[field] = current[field];
        after[field] = role[field];
    }
    if (Object.keys(after).length) await audit(req, 'org_role.update', { type: 'org_role', id: roleId, orgId }, before, after);
    const usage = await orgRoleStore.usageCounts(orgId);
    res.json({ role: rules.customRoleView(role, usage[roleId]) });
});

router.delete('/org-roles/:roleId', requirePrimaryOrgAdmin(), async (/** @type {import('express').Request<{ roleId: string }>} */ req, res) => {
    const orgId = primaryOrg(req);
    const roleId = String(req.params.roleId || '');
    rules.assertNotBuiltin(roleId);
    const current = await orgRoleStore.getCustomRole(orgId, roleId);
    const result = current ? await orgRoleStore.deleteCustomRole(orgId, roleId) : null;
    if (!current || !result) throw new HttpError(404, 'role_not_found', 'Role not found');
    if ('blocked' in result) {
        throw new HttpError(409, 'role_in_use', 'This role is still assigned. Take it away from everyone who has it first.', result.blocked);
    }
    await audit(req, 'org_role.delete', { type: 'org_role', id: roleId, orgId },
        { label: current.label, description: current.description, permissions: current.permissions }, null);
    res.json({ success: true, id: roleId });
});

// ── Assignments ─────────────────────────────────────────────────────────────

router.get('/org-roles/assignments', requireAdmin, async (req, res) => {
    // The organisation GET /org-roles shows: the caller's own, or the one a platform admin names with ?orgId.
    const own = req.session?.user?.organizationId
        || (await userStore.getUser(req.session?.user?.id).catch((/** @type {unknown} */ e) => fallback('orgCustomRole:assignments-user', e, null)))?.organizationId
        || null;
    const orgId = await resolveChosenOrgId(req, own);
    if (!orgId) return res.json(await rules.assignmentsListing(null, [], []));
    const [users, groups] = await Promise.all([userStore.getAllUsers(), userStore.getAllGroups()]);
    res.json(await rules.assignmentsListing(orgId, users || [], groups || []));
});

/**
 * Replace the additional roles of one user or group in `orgId`, after the checks every assignment meets.
 * @param {import('express').Request} req
 * @param {{ orgId: string, userId?: string, groupId?: string }} subject
 */
async function assignRoles(req, { orgId, userId, groupId }) {
    /** @type {{ roleIds: string[] }} */
    const { roleIds: requested } = req.body;
    const roleIds = rules.roleIdsOf(requested);
    await rules.assertAssignableExtraRoles(roleIds, orgId);
    const current = (await orgRoleStore.assignmentsFor(userId || null, groupId ? [groupId] : []))
        .filter((a) => a.orgId === orgId && (userId ? a.userId === userId : a.groupId === groupId))
        .map((a) => a.roleId);
    const added = roleIds.filter((id) => !current.includes(id));
    if (added.length) await rules.assertGrantableRoles(await heldBy(req), orgId, added, await isOrgAdminForOrg(req, orgId));

    const result = await storeCall(orgRoleStore.setSubjectRoles({ orgId, userId, groupId, roleIds, by: actorOf(req) }));
    const target = { type: userId ? 'user' : 'group', id: /** @type {string} */ (userId || groupId), orgId };
    if (result.added.length) await audit(req, 'org_role.assign', target, null, { roles: result.added });
    if (result.removed.length) await audit(req, 'org_role.unassign', target, { roles: result.removed }, null);
    return { orgId, roleIds, added: result.added, removed: result.removed };
}

router.put('/users/:id/org-roles', requireOrgAdminForUser, validate({ body: SubjectRolesBody }), async (/** @type {import('express').Request<{ id: string }>} */ req, res) => {
    const target = await userStore.getUser(req.params.id);
    if (!target) throw new HttpError(404, 'user_not_found', 'User not found');
    const orgId = target.organizationId;
    if (!orgId) throw new HttpError(400, 'no_organization', 'This user is not in an organisation.');
    const saved = await assignRoles(req, { orgId, userId: target.id });
    res.json({ userId: target.id, mainRole: target.orgRole || '', ...saved });
});

router.put('/groups/:id/org-roles', requireAuth, validate({ body: SubjectRolesBody }), async (/** @type {import('express').Request<{ id: string }>} */ req, res) => {
    const group = await userStore.getGroup(req.params.id);
    if (!group) throw new HttpError(404, 'group_not_found', 'Group not found');
    const orgId = group.organizationId;
    if (!orgId) throw new HttpError(400, 'group_without_organization', 'Only a group of an organisation can hold organisation roles.');
    const held = await heldBy(req);
    if (!(held.holds('org_admin', orgId) || held.holds('manage_users', orgId))) {
        throw new HttpError(403, 'org_admin_required', 'Organisation admin access required to manage groups');
    }
    const saved = await assignRoles(req, { orgId, groupId: group.id });
    res.json({ groupId: group.id, mainRole: group.orgRole || '', ...saved });
});

module.exports = router;
