/**
 * Organisation roles end to end on the real schema (the boot ladder's, testUtils/pgliteTemplate.js) and the real
 * stores, no module mocking:
 *   - a custom MAIN role resolves in its own organisation (auth/permissionsResolve.js, auth/orgRoleCatalog.mts);
 *   - an additional role (stores/orgRoleStore.mts) holds in the right organisation only;
 *   - auth/admin/grantableRoleGuards.js: a custom orgRole grants what its definition holds, and a group's additional
 *     roles count towards what a member change hands out.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/admin/grantableRoleGuards.orgRoles.pg.test.js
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

const users = require('../../stores/user/users');
const permissions = require('../permissions');
const orgRoleStore = require('../../stores/orgRoleStore.mts');
const guards = require('./grantableRoleGuards');

/** @type {Record<string, string>} */
const role = {};

/** @param {string} userId */
const req = (userId) => /** @type {any} */ ({ session: { isAuthenticated: true, user: { id: userId, role: 'user' } } });

before(async () => {
    await q(`INSERT INTO organizations (id, name) VALUES ('orgA', 'A'), ('orgB', 'B')`);
    await q(`INSERT INTO groups (id, "organizationId", name) VALUES ('gA', 'orgA', 'Sales'), ('gB', 'orgB', 'Ops')`);
    role.delegate = (await orgRoleStore.createCustomRole({ orgId: 'orgA', label: 'People desk', permissions: ['manage_users'] })).id;
    role.knowledge = (await orgRoleStore.createCustomRole({ orgId: 'orgA', label: 'Librarians', permissions: ['manage_knowledge', 'all', 'org_admin'] })).id;
    role.foreign = (await orgRoleStore.createCustomRole({ orgId: 'orgB', label: 'Ops desk', permissions: ['use_solutions'] })).id;
    assert.equal(await users.createUser({ id: 'caller', username: 'caller', passwordHash: '', organizationId: 'orgA', orgRole: role.delegate }), true);
    assert.equal(await users.createUser({ id: 'bea', username: 'bea', passwordHash: '', organizationId: 'orgA', orgRole: 'member' }), true);
    await q(`UPDATE users SET groups = '["gB"]' WHERE id = 'bea'`);
    await q(`UPDATE groups SET "orgRole" = $1 WHERE id = 'gB'`, [role.delegate]); // orgA's role, named on a group of orgB
});
after(close);

test('a custom main role resolves in its own organisation, never with a forbidden permission', async () => {
    const held = await permissions.resolvePermissionsByOrg('caller');
    assert.equal(held.holds('manage_users', 'orgA'), true);
    assert.equal(held.holds('manage_users', 'orgB'), false);

    const bea = await permissions.resolvePermissionsByOrg('bea');
    assert.equal(bea.holds('manage_users', 'orgB'), false, 'orgA\'s role is unknown in orgB');

    await orgRoleStore.setSubjectRoles({ orgId: 'orgA', userId: 'bea', roleIds: [role.knowledge] });
    const flat = await permissions.getUserPermissions('bea');
    assert.ok(flat.includes('manage_knowledge'));
    assert.equal(flat.includes('all'), false, 'a stored forbidden id grants nothing');
    assert.equal(flat.includes('org_admin'), false);
    await orgRoleStore.setSubjectRoles({ orgId: 'orgA', userId: 'bea', roleIds: [] });
    assert.equal((await permissions.getUserPermissions('bea')).includes('manage_knowledge'), false, 'the store write dropped the cached set');
});

test('an additional role of a group holds in the group\'s organisation only', async () => {
    await orgRoleStore.setSubjectRoles({ orgId: 'orgB', groupId: 'gB', roleIds: [role.foreign] });
    // A row naming orgA's role in orgB, written past the store's check: unknown there.
    await q(`INSERT INTO org_role_assignments (org_id, role_id, group_id) VALUES ('orgB', $1, 'gB')`, [role.knowledge]);
    const bea = await permissions.resolvePermissionsByOrg('bea');
    assert.equal(bea.holds('use_solutions', 'orgB'), true);
    assert.equal(bea.holds('use_solutions', 'orgA'), false);
    assert.equal(bea.holds('manage_knowledge', 'orgB'), false);
    await q(`DELETE FROM org_role_assignments WHERE group_id = 'gB'`);
    await permissions.invalidateAllPermissionCaches();
});

test('a custom orgRole on a group grants what its definition holds in the group\'s organisation', async () => {
    const ask = (/** @type {string} */ requested, /** @type {string} */ orgId) =>
        guards.rejectUngrantableOrgRole({ userId: 'caller', session: req('caller').session, requested, orgId });
    assert.match(String(await ask(role.knowledge, 'orgA')), /manage_knowledge/);
    assert.equal(await ask(role.delegate, 'orgA'), null, 'the caller holds manage_users in orgA');
});

test('a member change counts the group\'s additional roles', async () => {
    const group = { id: 'gA', organizationId: 'orgA', permissions: [], roles: [] };
    assert.equal(await guards.rejectMembershipChange(req('caller'), group), null, 'the group hands out nothing yet');

    await orgRoleStore.setSubjectRoles({ orgId: 'orgA', groupId: 'gA', roleIds: [role.knowledge, 'dpo'] });
    const refused = String(await guards.rejectMembershipChange(req('caller'), group));
    assert.match(refused, /manage_knowledge/);
    assert.match(refused, /admin_compliance/);

    // Holding them in orgA (through additional roles of the caller) is enough.
    await orgRoleStore.setSubjectRoles({ orgId: 'orgA', userId: 'caller', roleIds: [role.knowledge, 'dpo'] });
    assert.equal(await guards.rejectMembershipChange(req('caller'), group), null);
});
