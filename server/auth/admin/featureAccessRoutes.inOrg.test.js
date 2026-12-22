'use strict';
/**
 * The access routes over the real router, the real stores and a real Postgres (PGlite): the
 * organisation-admin right they ask for is held IN the organisation being changed, not through a
 * group of another organisation; and a platform admin names the organisation a self-scoped write
 * changes.
 *
 * Run: cd server && node --test auth/admin/featureAccessRoutes.inOrg.test.js
 */

delete process.env.REDIS_URL;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'fa-test-session-secret-0123456789abcdef';
process.env.MASTER_ENCRYPTION_KEY = process.env.MASTER_ENCRYPTION_KEY || 'fa-test-master-key-0123456789abcdef0123456789';

const { usePglitePool } = require('../../testUtils/pglitePool');
const { close: closePg } = usePglitePool();
const h = require('../../testUtils/routeHarness');

const ORG_A = 'org-fa-a';
const ORG_B = 'org-fa-b';
const mk = (id, org, extra = {}) => ({ id, username: id, email: `${id}@fa.test`, organizationId: org, role: 'user', orgRole: 'member', groups: [], ...extra });
const ADMIN_A = mk('fa-admin-a', ORG_A, { orgRole: 'org_admin' });
// A member of A who holds the organisation-admin permission only through a group of B.
const CROSS = mk('fa-cross', ORG_A, { groups: ['fa-b-admins'] });
const GROUP_HOME = mk('fa-group-home', ORG_B, { groups: ['fa-b-admins'] });
const ROOT = mk('fa-root', null, { role: 'admin', orgRole: '' });

let api;
let userStore;

before(async () => {
    userStore = require('../../stores/userStore');
    await userStore.initDB();
    for (const id of [ORG_A, ORG_B]) await userStore.createOrganization({ id, name: id }, { autoGrantTrial: false });
    await userStore.createGroup({ id: 'fa-b-admins', name: 'B admins', organizationId: ORG_B, orgRole: 'org_admin', permissions: ['org_admin', 'manage_users'] });
    await userStore.createGroup({ id: 'fa-a-team', name: 'A team', organizationId: ORG_A, permissions: [] });
    for (const u of [ADMIN_A, CROSS, GROUP_HOME, ROOT]) await userStore.createUser({ ...u, passwordHash: 'x' });
    api = h.serve('/', require('./featureAccessRoutes'), { user: ADMIN_A });
}, { timeout: 120_000 });

after(async () => {
    await api.close();
    await closePg();
});

test('an organisation-admin permission from a group of another organisation changes nothing in the home organisation', async () => {
    const as = { user: CROSS };
    assert.equal((await api.call('PUT', '/groups/fa-a-team/access', { ...as, body: { granted: [] } })).status, 403);
    assert.equal((await api.call('PUT', '/me/active-features', { ...as, body: { integrationsEnabled: [] } })).status, 403);
    assert.equal((await api.call('PUT', '/me/org-access', { ...as, body: { granted: [] } })).status, 403);
    assert.equal((await api.call('GET', '/me/active-features', as)).status, 403);
});

test('the organisation admin of A changes A', async () => {
    const group = await api.call('PUT', '/groups/fa-a-team/access', { body: { granted: [] } });
    assert.equal(group.status, 200, group.text);
    const features = await api.call('PUT', '/me/active-features', { body: { integrationsEnabled: [] } });
    assert.equal(features.status, 200, features.text);
    assert.equal(features.body.orgId, ORG_A);
});

test('a platform admin changes the organisation named by ?orgId', async () => {
    const as = { user: ROOT };
    const named = await api.call('PUT', `/me/active-features?orgId=${ORG_B}`, { ...as, body: { integrationsEnabled: [] } });
    assert.equal(named.status, 200, named.text);
    assert.equal(named.body.orgId, ORG_B);
    assert.equal((await api.call('GET', '/me/active-features', as)).status, 200, 'reading without a named organisation still works');
});

test('the product flag follows only the home organisation and never includes the stored policy', async () => {
    const store = require('../../stores/configStore');
    const read = async () => (await api.call('GET', '/my-entitlements', { user: CROSS })).body;
    await store.setConfig('org_privacy_shield_' + ORG_A, { enabled: false });
    await store.setConfig('org_privacy_shield_' + ORG_B, { enabled: true });
    assert.equal((await read()).privacyShieldOrgId, null);
    await store.setConfig('org_privacy_shield_' + ORG_A, { enabled: true, piiAllowTerms: ['private-example'] });
    const on = await read();
    assert.equal(on.privacyShieldOrgId, ORG_A);
    assert.ok(!JSON.stringify(on).includes('private-example'));
});

test('management discovery follows the verified home organisation admin role, even while disabled', async () => {
    const store = require('../../stores/configStore');
    const read = async user => (await api.call('GET', '/my-entitlements', { user })).body;
    await store.setConfig('org_privacy_shield_' + ORG_A, { enabled: false, piiAllowTerms: ['private-fixture'] });
    await store.setConfig('org_privacy_shield_' + ORG_B, { enabled: false });
    const direct = await read(ADMIN_A);
    assert.equal(direct.privacyShieldOrgId, null);
    assert.equal(direct.privacyShieldManageOrgId, ORG_A);
    assert.equal((await read(GROUP_HOME)).privacyShieldManageOrgId, ORG_B);
    assert.equal((await read(CROSS)).privacyShieldManageOrgId, null);
    assert.ok(!JSON.stringify(direct).includes('private-fixture'));
});
