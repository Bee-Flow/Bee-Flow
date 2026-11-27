/**
 * routes/groupPicker.js — GET /api/groups/picker, the groups a sharing picker offers (publish an agent, share a
 * meeting note or a document): a member sees the groups they are in, someone who manages agents, users or the
 * organisation sees every group of their organisation, never another organisation's. Only id, name and organisation.
 *
 * Run: cd server && node --test routes/groupPicker.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../testUtils/routeHarness');
const { makeGroupPickerRouter } = require('./groupPicker.mts');

const GROUPS = [
    { id: 'g-sales', name: 'Sales', organizationId: 'org1', permissions: ['manage_users'], azureGroupId: 'x' },
    { id: 'g-legal', name: 'Legal', organizationId: 'org1' },
    { id: 'g-other', name: 'Elsewhere', organizationId: 'org2' },
];
const USERS = { ann: { id: 'ann', groups: ['g-sales'] }, bob: { id: 'bob', groups: '["g-legal"]' }, adm: { id: 'adm', groups: [] } };
const PERMS = { ann: ['chat'], bob: ['chat'], adm: ['manage_agents'] };

const api = serve('/api/groups/picker', makeGroupPickerRouter({
    getAllGroups: async () => GROUPS,
    getUser: async (id) => USERS[id] || null,
    getUserPermissions: async (id) => PERMS[id] || [],
    resolveUserOrgIds: async () => new Set(['org1']),
    requireAuth: (req, res, next) => (req.session?.user ? next() : res.status(401).json({ error: 'Not authenticated' })),
}));
after(() => api.close());

const as = (id) => ({ id, organizationId: 'org1', role: 'user' });

test('a member sees the groups they are in, by id and name only', async () => {
    const ann = await api.call('GET', '/api/groups/picker', { user: as('ann') });
    assert.strictEqual(ann.status, 200);
    assert.deepStrictEqual(ann.body, [{ id: 'g-sales', name: 'Sales', organizationId: 'org1' }]);
    assert.deepStrictEqual((await api.call('GET', '/api/groups/picker', { user: as('bob') })).body.map((g) => g.id), ['g-legal']);
});

test('someone who manages agents sees every group of their organisation, never another one', async () => {
    const res = await api.call('GET', '/api/groups/picker', { user: as('adm') });
    assert.deepStrictEqual(res.body.map((g) => g.id), ['g-legal', 'g-sales']);
});

test('no session is a 401, and a query it does not take is refused', async () => {
    assert.strictEqual((await api.call('GET', '/api/groups/picker', { user: null })).status, 401);
    assert.strictEqual((await api.call('GET', '/api/groups/picker?all=1', { user: as('ann') })).status, 400);
});
