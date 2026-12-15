// @typecheck strict
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { serve } = require('../testUtils/routeHarness');
const { _clearCoworkPolicyCache } = require('../core/entitlements/coworkPolicy.mts');

test('only an administrator of this organisation can set the orb default and it leaves run permissions intact', async t => {
    const users = require('../stores/userStore');
    const config = require('../stores/configStore');
    const admin = { id: 'manager', organizationId: 'org1', orgRole: 'org_admin' };
    const member = { id: 'member', organizationId: 'org1', orgRole: 'member' };
    const original = { readOnly: true, ceiling: 'asks_everything', unattendedApps: ['calendar'], monthlyBudget: 25 };
    const settings = new Map(/** @type {[string, unknown][]} */ ([['org_cowork_policy_org1', original]]));
    t.mock.method(users, 'getUser', async (/** @type {string} */ id) => id === admin.id ? admin : member);
    t.mock.method(users, 'getAllGroups', async () => []);
    const audit = t.mock.method(users, 'logAccessAudit', async () => {});
    t.mock.method(config, 'getConfig', async (/** @type {string} */ key) => settings.get(key));
    const save = t.mock.method(config, 'setConfig', async (/** @type {string} */ key, /** @type {unknown} */ value) => { settings.set(key, value); });

    const api = serve('/api/cowork', require('./coworkPolicyRoutes'), { user: member });
    t.after(api.close);
    t.after(_clearCoworkPolicyCache);
    const path = '/api/cowork/policy/org1';
    const body = { orbDefault: 'off' };
    assert.equal((await api.call('PUT', path, { user: null, body })).status, 401);
    assert.equal((await api.call('PUT', path, { body })).status, 403);
    assert.equal((await api.call('PUT', '/api/cowork/policy/org2', { user: admin, body })).status, 403);
    for (const orbDefault of ['inherit', 'unknown']) {
        assert.equal((await api.call('PUT', path, { user: admin, body: { orbDefault } })).status, 400);
    }
    assert.equal(save.mock.callCount(), 0);
    assert.equal(audit.mock.callCount(), 0);

    const mine = '/api/cowork/policy/mine';
    const before = await api.call('GET', mine);
    assert.equal(before.status, 200);
    assert.equal(before.body.orbDefault, undefined);
    const changed = await api.call('PUT', path, { user: admin, body });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.body, { ...before.body, ...body });
    assert.deepEqual((await api.call('GET', mine)).body, changed.body);
    assert.equal(save.mock.callCount(), 1);
    assert.equal(audit.mock.callCount(), 1);
    assert.deepEqual(audit.mock.calls[0].arguments.slice(0, 4), ['cowork_policy.set', 'organization', 'org1', 'manager']);
});
