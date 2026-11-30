// @typecheck strict
// Two agent rights: create_agents (make agents and change the ones you made)
// and manage_agents (every agent in the organisation). The builder roles hold
// both; the Roles screen lets an organisation hand create_agents to anyone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
// Through auth/permissions, which wires the catalogue's dependencies (a split module alone throws).
const { SYSTEM_PERMISSIONS, Permissions, getOrgRolePermissions } = require('./permissions');
const { EDITABLE_PERMISSIONS } = require('./orgRolePolicy');

test('create_agents is in the catalogue, next to manage_agents', () => {
    assert.equal(Permissions.CREATE_AGENTS, 'create_agents');
    const create = SYSTEM_PERMISSIONS.find((p) => p.id === 'create_agents');
    assert.ok(create, 'create_agents is in the catalogue');
    assert.equal(create.name, 'Create agents');
    assert.match(create.description, /own/);
    const manage = SYSTEM_PERMISSIONS.find((p) => p.id === 'manage_agents');
    assert.ok(manage);
    assert.equal(manage.name, 'Manage all agents');
});

test('the builder roles hold create_agents; the others do not gain it', () => {
    const mapping = getOrgRolePermissions();
    for (const role of ['org_admin', 'agent_admin', 'agent_editor']) {
        assert.ok(mapping[role].includes('create_agents'), `${role} creates agents`);
        // Nothing is taken away from a role a running organisation relies on.
        assert.ok(mapping[role].includes('manage_agents'), `${role} keeps manage_agents`);
    }
    for (const role of ['member', 'dpo', 'isms_auditor']) {
        assert.ok(!mapping[role].includes('create_agents'), `${role} does not create agents by default`);
    }
});

test('an organisation can switch create_agents on per role, listed before manage_agents', () => {
    const i = EDITABLE_PERMISSIONS.indexOf('create_agents');
    assert.ok(i >= 0, 'create_agents is editable');
    assert.ok(i < EDITABLE_PERMISSIONS.indexOf('manage_agents'));
});

test('requirePermission takes alternatives: the agent builder opens for either right', () => {
    const { requirePermission } = require('./permissions');
    const { readGate } = require('./gateMeta');
    assert.deepEqual(readGate(requirePermission('create_agents', 'manage_agents')), { axis: 'rbac', anyOf: ['create_agents', 'manage_agents', 'all'] });
    assert.deepEqual(readGate(requirePermission('manage_agents')), { axis: 'rbac', anyOf: ['manage_agents', 'all'] });
});
