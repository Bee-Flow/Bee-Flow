// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');

const checked = [];
const homeScope = { orgScope: async req => req.session.user.id === 'group-only'
    ? { userId: 'group-only', homeOrgId: null, orgId: 'other', isSuperAdmin: false }
    : { homeOrgId: 'home' } };
async function hasPermissionInOrg(id, permission, orgId) {
    checked.push([id, permission, orgId]);
    return id === 'home-dpo' && orgId === 'home';
}
const pass = (_req, _res, next) => next();
const hub = 'compliance_hub_gdpr';
const portability = 'compliance_hub_data_act';
const reads = [];
const auth = require('../../auth/permissions');
const entitlements = require('../../core/entitlements/entitlements');
const policy = require('../../compliance/frameworkPolicy');
mock.method(auth, 'hasPermissionInOrg', hasPermissionInOrg);
mock.method(auth, 'requireAuth', pass);
mock.method(auth, 'requirePermission', () => pass);
mock.method(require('../../auth/orgScope'), 'orgScope', homeScope.orgScope);
mock.method(entitlements, 'resolveEntitlements', async () => new Set([hub]));
mock.method(entitlements, 'snapshotHas', (caps, cap) => caps.has(cap));
mock.method(policy, 'requireHubAccess', async () => {});
mock.method(policy, 'licensedRegulations', async (_orgId, { req }) => new Set(req.session.user.licensed ? ['DATA_ACT'] : ['GDPR']));
mock.method(require('./shared'), 'resolveOrgId', async () => 'home');
mock.method(require('../../compliance/dataPortability/exportRegistry'), 'coverageMatrix', async orgId => {
    reads.push(orgId);
    return [];
});
after(async () => { mock.restoreAll(); await require('../../db').disconnectRedis(); });
const { requireHomeCompliance, requirePublishedPolicyAccess } = require('./controlsAccess');

async function decision(guard, id) {
    const outcome = {};
    const req = { session: { isAuthenticated: true, user: { id, organizationId: 'foreign' } } };
    const res = {
        status(status) { outcome.status = status; return this; },
        json(body) { outcome.body = body; },
    };
    await guard(req, res, error => { if (error) throw error; outcome.allowed = true; });
    return outcome;
}

test('only the verified home organisation can supply the Compliance admin permission', async () => {
    assert.deepEqual(await decision(requireHomeCompliance, 'foreign-admin'), { status: 403, body: { error: 'forbidden' } });
    assert.deepEqual(await decision(requireHomeCompliance, 'home-dpo'), { allowed: true });
    assert.deepEqual(checked, [['foreign-admin', 'admin_compliance', 'home'], ['home-dpo', 'admin_compliance', 'home']]);
});

test('the published member policy guard preserves authenticated access without the admin permission', async () => {
    assert.deepEqual(await decision(requirePublishedPolicyAccess, 'member'), { allowed: true });
    assert.equal(checked.some(([id]) => id === 'member'), false);
});

test('a group-only admin on a multi-organisation self-hosted server cannot reach the default records', async t => {
    t.mock.method(require('../../license'), 'deploymentMode', () => 'self-hosted');
    const denied = { status: 403, body: { error: 'org_required' } };
    assert.deepEqual(await decision(requireHomeCompliance, 'group-only'), denied);
    assert.deepEqual(await decision(requirePublishedPolicyAccess, 'group-only'), denied);
    const { homeComplianceMenu } = require('../../auth/admin/homeComplianceMenu');
    const effective = { core: [hub, 'other'], beta: [hub], integration: [] };
    const menu = await homeComplianceMenu({ session: { user: { id: 'group-only' } } }, effective);
    assert.deepEqual(menu, { ...effective, core: ['other'], beta: [] });
});

test('foreign admin permissions do not expose the home Compliance menu', async () => {
    const { homeComplianceMenu } = require('../../auth/admin/homeComplianceMenu');
    const effective = { core: [hub, portability, 'other'], beta: [hub], integration: [] };
    const req = id => ({ session: { user: { id } } });
    assert.deepEqual(await homeComplianceMenu(req('foreign-admin'), effective), { ...effective, core: ['other'], beta: [] });
    assert.deepEqual(await homeComplianceMenu(req('home-dpo'), effective), { ...effective, core: [hub, 'other'] });
});

test('the direct portability matrix checks the home Data Act licence even while checks are paused', async () => {
    const { dispatcher } = require('../../testUtils/routeHarness');
    const dispatch = dispatcher(require('./portability'));
    const request = licensed => dispatch({ method: 'GET', url: '/portability', session: { user: { id: 'home-dpo', licensed } } });
    const locked = await request(false);
    assert.equal(locked.statusCode, 403);
    assert.equal(locked.body.feature, portability);
    assert.deepEqual(reads, []);
    assert.equal((await request(true)).statusCode, 200);
    assert.deepEqual(reads, ['home']);
});
