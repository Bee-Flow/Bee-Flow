// @typecheck strict
/**
 * Unit — a group's orgRole in _evalOrgAdmin. Members of a group whose orgRole
 * is the organisation admin role resolve to that role's permissions in the
 * group's organisation (auth/permissionGrants.mts), so the org-admin decision
 * counts them as admins of that organisation, and of no other.
 * Run: node --test auth/permissionsOrgGates.groupOrgRole.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const { recordDb } = require('../testUtils/routeHarness');
// permissions.js loads userStore and db; a recording pool keeps them off Postgres.
recordDb();
const { _evalOrgAdmin } = require('./permissions');

const groups = [
    { id: 'g-a-admins', organizationId: 'orgA', permissions: [], roles: [], orgRole: 'org_admin' },
    { id: 'g-a-legacy', organizationId: 'orgA', permissions: [], roles: [], orgRole: 'admin' },
    { id: 'g-a-members', organizationId: 'orgA', permissions: [], roles: [], orgRole: 'member' },
    { id: 'g-global-admins', organizationId: null, permissions: [], roles: [], orgRole: 'org_admin' },
];
const member = (/** @type {string[]} */ groupIds) => ({ organizationId: 'orgB', orgRole: 'member', groups: groupIds });

test('a group whose orgRole is the org admin role makes its members admins of the group\'s organisation', () => {
    assert.strictEqual(_evalOrgAdmin(member(['g-a-admins']), groups, 'orgA'), true);
    assert.strictEqual(_evalOrgAdmin(member(['g-a-admins']), groups, 'orgA', { strictOrgRole: true }), true);
});

test('the legacy admin value on a group counts by default and not under strictOrgRole', () => {
    assert.strictEqual(_evalOrgAdmin(member(['g-a-legacy']), groups, 'orgA'), true);
    assert.strictEqual(_evalOrgAdmin(member(['g-a-legacy']), groups, 'orgA', { strictOrgRole: true }), false);
});

test('the group\'s orgRole holds in the group\'s organisation only', () => {
    assert.strictEqual(_evalOrgAdmin(member(['g-a-admins']), groups, 'orgB'), false);
    assert.strictEqual(_evalOrgAdmin({ organizationId: 'orgA', orgRole: 'member', groups: ['g-global-admins'] }, groups, 'orgA'), false);
});

test('a group with another orgRole administers nothing', () => {
    assert.strictEqual(_evalOrgAdmin(member(['g-a-members']), groups, 'orgA'), false);
});
