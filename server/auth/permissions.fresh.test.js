// @typecheck
'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../testUtils/stubRequire');

const id = 'person';
const base = { id, organizationId: 'one', orgRole: 'member', role: 'user', groups: ['g'] };
const customId = 'role_00000000-0000-4000-8000-00000000000a';
const right = 'use_automations';
let user, policy, group, reads, custom, assignments;
const restore = installResolveStub({
    '../stores/userStore': {
        getUser: async () => user,
        getAllGroups: async () => [group],
        getAllRoles: async () => [],
        getOrgBetaEveryone: async () => [],
        getOrgRoleAssignmentsFor: async () => assignments,
    },
    '../stores/configStore': {
        async getConfigFresh(key) {
            if (policy instanceof Error) throw policy;
            reads.push(key);
            return policy;
        },
    },
    '../db': {
        getRedis: () => null,
        async run(sql, params) {
            assert.match(sql, /FROM org_custom_roles/);
            assert.deepEqual(params, ['one']);
            return { rows: custom };
        },
    },
});
after(restore);

const { resolveFreshAccountPermissions: resolve } = require('./permissions');
beforeEach(() => {
    user = { ...base };
    group = { id: 'g', organizationId: 'two', permissions: [right] };
    policy = null;
    reads = [];
    assignments = [];
    custom = [];
});

test('applying or withdrawing a role policy is visible on the very next decision', async () => {
    user.orgRole = 'agent_editor';
    group = { id: 'g', organizationId: 'one', orgRole: 'member' };
    assert.equal((await resolve(id))?.holds(right), true);
    policy = { agent_editor: [] };
    assert.equal((await resolve(id))?.holds(right), false);
    policy.member = [right];
    assert.equal((await resolve(id))?.holds(right), true);
    assert.deepEqual(reads, Array(3).fill('org_role_permissions_one'), 'one role policy read per request');
});

test('a grant elsewhere does not apply and group-only accounts use the current group organisation', async () => {
    assert.equal((await resolve(id))?.holds(right), false);
    group.organizationId = 'one';
    assert.equal((await resolve(id))?.holds(right), true);
    user.organizationId = '';
    assert.equal((await resolve(id))?.orgId, 'one');
    user.groups = [];
    assert.equal((await resolve(id))?.orgId, null);
});

test('a custom role cannot outlive revocation on another server', async () => {
    assignments = [{ roleId: customId, userId: id, orgId: 'one' }];
    custom = [{ id: customId, permissions: [right] }];
    assert.equal((await resolve(id))?.holds(right), true);
    custom = [];
    assert.equal((await resolve(id))?.holds(right), false);
});

test('failed or malformed role reads never fall back to editor defaults', async () => {
    user.orgRole = 'agent_editor';
    for (policy of [new Error('offline'), 'invalid', { agent_editor: 'invalid' }]) await assert.rejects(resolve(id));
});

test('admin elevation, suspension and deleted accounts use the live account', async () => {
    user.role = 'admin';
    assert.equal((await resolve(id))?.holds(right), true);
    user.status = 'suspended';
    assert.equal(await resolve(id), null);
    user = null;
    assert.equal(await resolve(id), null);
    assert.equal(await resolve(''), null);
});
