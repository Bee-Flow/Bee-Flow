/**
 * The organisation-role routes end to end on the real schema (testUtils/pgliteTemplate.js ladder) behind the real
 * admin router and its real gates (auth/adminRoutes.js): defining custom roles (auth/admin/orgCustomRoleRoutes.js),
 * the list (GET /auth/org-roles), the additional roles of users and groups, and the value checks on a main role
 * (users, groups, invitations). Only the session comes from outside.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/admin/orgCustomRoleRoutes.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'integration-test-session-secret-0123456789abcdef';
delete process.env.REDIS_URL;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { query: q, close } = usePglitePool(ladderPglite());

const h = require('../../testUtils/routeHarness');
const users = require('../../stores/user/users');
const permissions = require('../permissions');
const orgRoleStore = require('../../stores/orgRoleStore.mts');
const { roleOnArrival } = require('./orgCustomRoleRules.mts');

const person = (/** @type {string} */ id, /** @type {string} */ organizationId, extra = {}) => ({ id, username: id, organizationId, role: 'user', ...extra });
const ADMIN_A = person('admin-a', 'orgA');
const DESK_A = person('desk-a', 'orgA');
const MEMBER_A = person('member-a', 'orgA');
const ADMIN_B = person('admin-b', 'orgB');
const MEMBER_B = person('member-b', 'orgB');
const ROOT = { id: 'root-op', username: 'root-op', role: 'admin', organizationId: null };

/** @type {ReturnType<typeof h.serve>} */
let api;
/** @type {Record<string, string>} */
const role = {};

/**
 * @param {Record<string, unknown>} user
 * @param {string} method
 * @param {string} url
 * @param {unknown} [body]
 */
const call = (user, method, url, body) => api.call(method, url, { user, body });

/** @param {string} action */
async function audited(action) {
    return (await q('SELECT target_id, organization_id, old_values, new_values FROM access_audit_log WHERE action = $1 ORDER BY created_at', [action])).rows;
}

before(async () => {
    await q(`INSERT INTO organizations (id, name) VALUES ('orgA', 'A'), ('orgB', 'B')`);
    await q(`INSERT INTO groups (id, "organizationId", name) VALUES ('gA', 'orgA', 'Sales'), ('gB', 'orgB', 'Ops'), ('gGlobal', NULL, 'Everyone')`);
    role.desk = (await orgRoleStore.createCustomRole({ orgId: 'orgA', label: 'People desk', permissions: ['manage_users', 'use_forms'] })).id;
    role.foreign = (await orgRoleStore.createCustomRole({ orgId: 'orgB', label: 'Ops desk', permissions: ['use_solutions'] })).id;
    for (const [u, orgRole] of [[ADMIN_A, 'org_admin'], [DESK_A, role.desk], [MEMBER_A, 'member'], [ADMIN_B, 'org_admin'], [MEMBER_B, 'member'], [ROOT, '']]) {
        assert.equal(await users.createUser({ ...u, orgRole, passwordHash: '', email: `${u.id}@example.test` }), true);
    }
    await permissions.invalidateAllPermissionCaches();
    api = h.serve('/auth', require('../adminRoutes'), { user: ADMIN_A });
});
after(async () => {
    await api.close();
    await close();
});

test('an org admin defines a custom role; the list shows it after the built-in rows', async () => {
    const res = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'Reviewers', description: 'Reads forms', permissions: ['use_forms', 'manage_knowledge'] });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.role.custom, true);
    assert.equal(res.body.role.label, 'Reviewers');
    assert.deepEqual([...res.body.role.permissions].sort(), ['manage_knowledge', 'use_forms']);
    role.reviewers = res.body.role.id;

    const list = await call(ADMIN_A, 'GET', '/auth/org-roles');
    assert.equal(list.status, 200, list.text);
    const ids = list.body.roles.map((/** @type {{ id: string }} */ r) => r.id);
    assert.ok(ids.indexOf('member') < ids.indexOf(role.reviewers), 'custom roles come after the built-in ones');
    assert.ok(!ids.includes(role.foreign), 'another organisation\'s role is not listed');
    const member = list.body.roles.find((/** @type {{ id: string }} */ r) => r.id === 'member');
    assert.equal(member.custom, false);
    assert.equal(member.label, 'Member');
    assert.ok(member.counts.mainUsers >= 1);
    const desk = list.body.roles.find((/** @type {{ id: string }} */ r) => r.id === role.desk);
    assert.equal(desk.counts.mainUsers, 1);
    const grantable = list.body.customGrantable.map((/** @type {{ id: string }} */ p) => p.id);
    assert.ok(grantable.includes('use_forms'));
    for (const forbidden of ['all', 'org_admin', 'admin_support', 'dpo']) assert.ok(!grantable.includes(forbidden), forbidden);
    assert.ok(list.body.customGrantable.every((/** @type {{ group: string }} */ p) => typeof p.group === 'string'));
    // `held`: what this org admin may hand out; a permission org_admin does not carry is offered greyed out.
    const heldOf = Object.fromEntries(list.body.customGrantable.map((/** @type {{ id: string, held: boolean }} */ p) => [p.id, p.held]));
    assert.equal(heldOf.use_forms, true);
    assert.ok(Object.values(heldOf).every((v) => typeof v === 'boolean'));
    assert.deepEqual(list.body.limits, { customRoles: 50, extraRoles: 20 });

    const [row] = (await audited('org_role.create')).filter((r) => r.target_id === role.reviewers);
    assert.equal(row.organization_id, 'orgA');
});

test('a definition with a forbidden, unknown or built-in-named entry is refused', async () => {
    for (const [body, code] of [
        [{ label: 'Wildcard', permissions: ['all'] }, 'forbidden_permission'],
        [{ label: 'Admins too', permissions: ['org_admin'] }, 'forbidden_permission'],
        [{ label: 'Typo', permissions: ['use_formz'] }, 'unknown_permission'],
        [{ label: 'member', permissions: [] }, 'label_reserved'],
        [{ label: 'organisation ADMIN', permissions: [] }, 'label_reserved'],
        [{ label: 'Copy', copyOf: 'wizard' }, 'unknown_org_role'],
        [{ label: 'Copy', copyOf: role.foreign }, 'unknown_org_role'],
    ]) {
        const res = await call(ADMIN_A, 'POST', '/auth/org-roles', body);
        assert.equal(res.status, 400, `${JSON.stringify(body)}: ${res.text}`);
        assert.equal(res.body.code, code, JSON.stringify(body));
    }
    const taken = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'REVIEWERS', permissions: [] });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.code, 'label_taken');
    const strayKey = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'Stray', permisions: [] });
    assert.equal(strayKey.status, 400);
});

test('a copy takes what the source role holds that a custom role may hold', async () => {
    const res = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'Privacy desk', copyOf: 'dpo' });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.role.copiedFrom, 'dpo');
    assert.ok(res.body.role.permissions.includes('admin_compliance'));
    assert.ok(!res.body.role.permissions.includes('dpo'), 'the role marker is not copied');
    await call(ADMIN_A, 'DELETE', `/auth/org-roles/${res.body.role.id}`);
});

test('only an admin of the organisation defines its roles, and only in their own organisation', async () => {
    const delegate = await call(DESK_A, 'POST', '/auth/org-roles', { label: 'Mine', permissions: [] });
    assert.equal(delegate.status, 403);
    const foreignPatch = await call(ADMIN_A, 'PATCH', `/auth/org-roles/${role.foreign}`, { label: 'Taken over' });
    assert.equal(foreignPatch.status, 404);
    const foreignPut = await call(ADMIN_A, 'PUT', `/auth/org-roles/${role.foreign}`, { permissions: [] });
    assert.equal(foreignPut.status, 404);
    const foreignDelete = await call(ADMIN_A, 'DELETE', `/auth/org-roles/${role.foreign}`);
    assert.equal(foreignDelete.status, 404);
    assert.ok(await orgRoleStore.getCustomRole('orgB', role.foreign));
});

test('the caller holds every permission a definition adds, unless they hold everything', async () => {
    // Organisation B withdraws Forms from its admins.
    const editable = await call(ADMIN_B, 'GET', '/auth/org-roles');
    const adminRow = editable.body.roles.find((/** @type {{ id: string }} */ r) => r.id === 'org_admin');
    const keep = adminRow.permissions.filter((/** @type {string} */ p) => editable.body.editablePermissions.includes(p) && p !== 'use_forms');
    assert.equal((await call(ADMIN_B, 'PUT', '/auth/org-roles/org_admin', { permissions: keep })).status, 200);

    const refused = await call(ADMIN_B, 'POST', '/auth/org-roles', { label: 'Form fillers', permissions: ['use_forms'] });
    assert.equal(refused.status, 403, refused.text);
    assert.equal(refused.body.code, 'permission_not_held');
    assert.deepEqual(refused.body.details.permissions, ['use_forms']);

    const byOperator = await call(ROOT, 'POST', '/auth/org-roles?orgId=orgB', { label: 'Form fillers', permissions: ['use_forms'] });
    assert.equal(byOperator.status, 201, byOperator.text);
    role.formsB = byOperator.body.role.id;

    // Editing it: what it already had may stay, an addition the caller lacks may not.
    assert.equal((await call(ADMIN_B, 'PATCH', `/auth/org-roles/${role.formsB}`, { description: 'Fills forms', permissions: ['use_forms', 'use_apps'] })).status, 200);
    const add = await call(ADMIN_B, 'PATCH', `/auth/org-roles/${role.formsB}`, { permissions: ['use_apps'] });
    assert.equal(add.status, 200, add.text);
    const back = await call(ADMIN_B, 'PATCH', `/auth/org-roles/${role.formsB}`, { permissions: ['use_apps', 'use_forms'] });
    assert.equal(back.status, 403);
    assert.equal(back.body.code, 'permission_not_held');
    const viaPut = await call(ADMIN_B, 'PUT', `/auth/org-roles/${role.formsB}`, { permissions: ['use_forms'] });
    assert.equal(viaPut.status, 403);

    // A custom main role is a grant too: B's admin cannot hand out the forms role.
    const asMain = await call(ADMIN_B, 'PUT', `/auth/users/${MEMBER_B.id}`, { orgRole: role.formsB });
    assert.equal(asMain.status, 200, 'the role no longer carries use_forms: ' + asMain.text);
    await call(ROOT, 'PATCH', `/auth/org-roles/${role.formsB}?orgId=orgB`, { permissions: ['use_forms'] });
    await call(ROOT, 'PUT', `/auth/users/${MEMBER_B.id}`, { orgRole: 'member' });
    const refusedMain = await call(ADMIN_B, 'PUT', `/auth/users/${MEMBER_B.id}`, { orgRole: role.formsB });
    assert.equal(refusedMain.status, 403, refusedMain.text);
    assert.equal(refusedMain.body.code, 'role_not_grantable');
    const refusedInvite = await call(ADMIN_B, 'POST', '/auth/invitations', { email: 'forms@example.test', role: role.formsB });
    assert.equal(refusedInvite.status, 403, refusedInvite.text);
});

test('PATCH edits a custom role only; PUT replaces only the part the built-in screen shows', async () => {
    const builtin = await call(ADMIN_A, 'PATCH', '/auth/org-roles/member', { label: 'Staff' });
    assert.equal(builtin.status, 409);
    assert.equal(builtin.body.code, 'builtin_role');

    const renamed = await call(ADMIN_A, 'PATCH', `/auth/org-roles/${role.reviewers}`, { label: 'Form reviewers', description: 'Reviews forms' });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.body.role.label, 'Form reviewers');
    assert.equal(renamed.body.role.description, 'Reviews forms');
    const [updated] = (await audited('org_role.update')).filter((r) => r.target_id === role.reviewers);
    assert.ok(updated, 'the rename is audited');

    const forbidden = await call(ADMIN_A, 'PATCH', `/auth/org-roles/${role.reviewers}`, { permissions: ['admin_support'] });
    assert.equal(forbidden.status, 400);

    // manage_knowledge is editable on the built-in screen; manage_users is not and survives a PUT that omits it.
    assert.equal((await call(ADMIN_A, 'PATCH', `/auth/org-roles/${role.reviewers}`, { permissions: ['manage_users', 'manage_knowledge', 'use_forms'] })).status, 200);
    const put = await call(ADMIN_A, 'PUT', `/auth/org-roles/${role.reviewers}`, { permissions: ['use_notebooks'] });
    assert.equal(put.status, 200, put.text);
    assert.deepEqual(put.body.permissions, ['use_notebooks']);
    assert.deepEqual([...put.body.role.permissions].sort(), ['manage_users', 'use_notebooks']);
});

test('additional roles of a user: assigned by the admin of the user\'s organisation, held there', async () => {
    const res = await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds: [role.reviewers, 'dpo', role.reviewers] });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.body.roleIds, [role.reviewers, 'dpo']);
    assert.equal(res.body.mainRole, 'member');
    assert.equal(res.body.orgId, 'orgA');
    const held = await permissions.resolvePermissionsByOrg(MEMBER_A.id);
    assert.equal(held.holds('use_notebooks', 'orgA'), true);
    assert.equal(held.holds('admin_compliance', 'orgA'), true);
    assert.equal(held.holds('use_notebooks', 'orgB'), false);

    for (const [roleIds, code] of [[['org_admin'], 'main_only_role'], [['admin'], 'main_only_role'], [[role.foreign], 'unknown_org_role'], [['wizard'], 'unknown_org_role']]) {
        const bad = await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds });
        assert.equal(bad.status, 400, JSON.stringify(roleIds));
        assert.equal(bad.body.code, code, JSON.stringify(roleIds));
    }
    const foreignAdmin = await call(ADMIN_B, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds: [] });
    assert.equal(foreignAdmin.status, 403);

    process.env.ORG_EXTRA_ROLES_MAX = '1';
    try {
        const over = await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds: [role.reviewers, 'dpo'] });
        assert.equal(over.status, 400);
        assert.equal(over.body.code, 'extra_role_limit');
    } finally { delete process.env.ORG_EXTRA_ROLES_MAX; }

    const assigned = await audited('org_role.assign');
    assert.ok(assigned.some((r) => r.target_id === MEMBER_A.id && r.organization_id === 'orgA'));
});

test('additional roles of a group: manage_users in the group\'s organisation, and only roles within the caller\'s grant', async () => {
    // The desk holds manage_users and use_forms in orgA through its custom main role.
    const tooMuch = await call(DESK_A, 'PUT', '/auth/groups/gA/org-roles', { roleIds: [role.reviewers] });
    assert.equal(tooMuch.status, 403, tooMuch.text);
    assert.equal(tooMuch.body.code, 'role_not_grantable');
    const marker = await call(DESK_A, 'PUT', '/auth/groups/gA/org-roles', { roleIds: ['dpo'] });
    assert.equal(marker.status, 403, 'a delegate is asked for the role marker too');

    const within = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'Forms only', permissions: ['use_forms'] });
    role.formsA = within.body.role.id;
    const ok = await call(DESK_A, 'PUT', '/auth/groups/gA/org-roles', { roleIds: [role.formsA] });
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(ok.body.roleIds, [role.formsA]);
    assert.equal(ok.body.groupId, 'gA');

    assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/gB/org-roles', { roleIds: [] })).status, 403);
    assert.equal((await call(MEMBER_B, 'PUT', '/auth/groups/gA/org-roles', { roleIds: [] })).status, 403);
    assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/gGlobal/org-roles', { roleIds: [] })).status, 400);
    assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/nope/org-roles', { roleIds: [] })).status, 404);
});

test('GET /org-roles/assignments says per role who holds it', async () => {
    const res = await call(ADMIN_A, 'GET', '/auth/org-roles/assignments');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.orgId, 'orgA');
    assert.deepEqual([...res.body.users[MEMBER_A.id]].sort(), [role.reviewers, 'dpo'].sort());
    assert.deepEqual(res.body.groups.gA, [role.formsA]);
    assert.deepEqual(res.body.byRole[role.reviewers].extraUsers.map((/** @type {{ id: string }} */ u) => u.id), [MEMBER_A.id]);
    assert.deepEqual(res.body.byRole[role.desk].mainUsers.map((/** @type {{ id: string }} */ u) => u.id), [DESK_A.id]);
    assert.deepEqual(res.body.byRole[role.formsA].extraGroups, [{ id: 'gA', name: 'Sales' }]);
    assert.ok(!JSON.stringify(res.body).includes(MEMBER_B.id), 'nothing of another organisation');
    const other = await call(ADMIN_A, 'GET', '/auth/org-roles/assignments?orgId=orgB');
    assert.equal(other.status, 403);
});

test('a role still held cannot be deleted; the refusal says by whom', async () => {
    const blocked = await call(ADMIN_A, 'DELETE', `/auth/org-roles/${role.reviewers}`);
    assert.equal(blocked.status, 409, blocked.text);
    assert.equal(blocked.body.code, 'role_in_use');
    assert.equal(blocked.body.details.counts.extraUsers, 1);
    assert.deepEqual(blocked.body.details.users.map((/** @type {{ id: string }} */ u) => u.id), [MEMBER_A.id]);

    assert.equal((await call(ADMIN_A, 'DELETE', '/auth/org-roles/member')).body.code, 'builtin_role');

    const cleared = await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds: ['dpo'] });
    assert.deepEqual(cleared.body.removed, [role.reviewers]);
    assert.ok((await audited('org_role.unassign')).some((r) => r.target_id === MEMBER_A.id));
    const gone = await call(ADMIN_A, 'DELETE', `/auth/org-roles/${role.reviewers}`);
    assert.equal(gone.status, 200, gone.text);
    assert.equal(await orgRoleStore.getCustomRole('orgA', role.reviewers), null);
    assert.ok((await audited('org_role.delete')).some((r) => r.target_id === role.reviewers));
});

test('a main role must be a role of the organisation it is held in', async () => {
    for (const orgRole of ['owner', role.foreign]) {
        const res = await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}`, { orgRole });
        assert.equal(res.status, 400, orgRole);
        assert.equal(res.body.code, 'unknown_org_role');
        const group = await call(ADMIN_A, 'PUT', '/auth/groups/gA', { orgRole });
        assert.equal(group.status, 400, orgRole);
        assert.equal(group.body.code, 'unknown_org_role');
    }
    const created = await call(ADMIN_A, 'POST', '/auth/users', { username: 'new-a', password: 'Correct-Horse-9-Battery', organizationId: 'orgA', orgRole: role.foreign });
    assert.equal(created.status, 400);
    assert.equal(created.body.code, 'unknown_org_role');

    assert.equal((await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}`, { orgRole: role.formsA })).status, 200);
    assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/gA', { orgRole: role.formsA })).status, 200);
    for (const legacy of ['', 'user', 'member']) {
        assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/gA', { orgRole: legacy })).status, 200, legacy);
    }

    const foreignInvite = await call(ADMIN_A, 'POST', '/auth/invitations', { email: 'x@example.test', role: role.foreign });
    assert.equal(foreignInvite.status, 400);
    const invite = await call(ADMIN_A, 'POST', '/auth/invitations', { email: 'y@example.test', role: role.formsA });
    assert.equal(invite.status, 200, invite.text);
});

test('an invitation\'s custom role is checked again on arrival', async () => {
    assert.equal(await roleOnArrival(role.formsA, 'orgA'), role.formsA);
    assert.equal(await roleOnArrival(role.foreign, 'orgA'), 'member');
    assert.equal(await roleOnArrival('dpo', 'orgA'), 'dpo');
});

test('a platform admin moving a user leaves the old organisation\'s custom roles behind', async () => {
    await call(ADMIN_A, 'PUT', `/auth/users/${MEMBER_A.id}/org-roles`, { roleIds: [role.formsA] });
    const res = await call(ROOT, 'PUT', `/auth/users/${MEMBER_A.id}`, { organizationId: 'orgB', orgRole: role.formsA });
    assert.equal(res.status, 200, res.text);
    const moved = await users.getUser(MEMBER_A.id);
    assert.equal(moved?.organizationId, 'orgB');
    assert.equal(moved?.orgRole, 'member', 'the echoed custom role of orgA is no role in orgB');
    assert.deepEqual(await orgRoleStore.assignmentsFor(MEMBER_A.id, []), []);
});

test('the number of custom roles per organisation is capped', async () => {
    const count = (await orgRoleStore.listCustomRoles('orgA')).length;
    process.env.ORG_CUSTOM_ROLES_MAX = String(count);
    try {
        const res = await call(ADMIN_A, 'POST', '/auth/org-roles', { label: 'One too many', permissions: [] });
        assert.equal(res.status, 409);
        assert.equal(res.body.code, 'custom_role_limit');
    } finally { delete process.env.ORG_CUSTOM_ROLES_MAX; }
});

test('a platform admin moving a group drops its custom main role of the old organisation', async () => {
    assert.equal((await call(ADMIN_A, 'PUT', '/auth/groups/gA', { orgRole: role.formsA })).status, 200);
    const res = await call(ROOT, 'PUT', '/auth/groups/gA', { organizationId: 'orgB' });
    assert.equal(res.status, 200, res.text);
    const group = (await q(`SELECT "organizationId", "orgRole" FROM groups WHERE id = 'gA'`)).rows[0];
    assert.deepEqual({ ...group }, { organizationId: 'orgB', orgRole: '' });
    const stray = await call(ROOT, 'PUT', '/auth/groups/gA', { orgRole: role.formsA });
    assert.equal(stray.status, 400, 'orgA\'s role is no role of the group\'s organisation now');
});
