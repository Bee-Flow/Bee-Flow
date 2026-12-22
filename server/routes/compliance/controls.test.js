// These isolated requests must not open the cross-replica permissions subscriber.
delete process.env.REDIS_URL;

const { test, mock, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const permissions = {
    requireAuth: (req, res, next) => req.session.user.id ? next() : res.sendStatus(401),
    requirePermission: () => (req, res, next) => req.session.user.id === 'member' ? res.sendStatus(403) : next(),
    isOrgAdminForOrg: async (req, orgId) => req.session.user.id === 'admin-a' && orgId === 'org-a',
};
const users = {
    'admin-a': { organizationId: 'org-a' },
    reader: { organizationId: 'org-a' },
    'foreign-admin': { organizationId: 'org-b' },
    member: { organizationId: 'org-a' },
    platform: {},
};
const writes = [];
const revision = 'a'.repeat(64);
const auth = require('../../auth/permissions');
const policy = require('../../compliance/frameworkPolicy');
mock.method(auth, 'requireAuth', permissions.requireAuth);
mock.method(auth, 'requirePermission', permissions.requirePermission);
mock.method(auth, 'isOrgAdminForOrg', permissions.isOrgAdminForOrg);
mock.method(require('../../stores/userStore'), 'getUser', async id => users[id]);
mock.method(policy, 'getControls', async (orgId, _req, canManage) =>
    ({ organizationId: orgId, canManage, revision, enabled: true, frameworks: [] }));
mock.method(policy, 'updateControls', async (orgId, _req, patch, actorId) => {
    writes.push({ orgId, patch, actorId });
    return { organizationId: orgId, enabled: patch.enabled };
});
const router = require('./controls');
const { terminalErrorHandler } = require('../../core/http/terminalErrorHandler');

let server, url;
before(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.session = { user: { id: req.headers['x-test-user'], organizationId: 'stale-org' }, adminSelectedOrgId: 'org-b' };
        next();
    });
    app.use('/api/compliance', router);
    app.use(terminalErrorHandler);
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    url = `http://127.0.0.1:${server.address().port}/api/compliance/controls`;
});
after(async () => { await new Promise(resolve => server.close(resolve)); mock.restoreAll(); await require('../../db').disconnectRedis(); });

const get = (user, query = '') => fetch(url + query, { headers: { 'x-test-user': user } });
const put = (user, body) => fetch(url, {
    method: 'PUT', headers: { 'x-test-user': user, 'content-type': 'application/json' },
    body: JSON.stringify(body),
});

test('GET resolves the current home account, rejects URL tenant overrides and preserves delegated read access', async () => {
    const delegated = await get('reader');
    assert.equal(delegated.status, 200);
    assert.deepEqual(await delegated.json(), { organizationId: 'org-a', canManage: false, revision, enabled: true, frameworks: [] });
    assert.equal((await get('admin-a', '?orgId=org-b')).status, 400);
    assert.equal((await get('member')).status, 403);
    assert.equal((await get('platform')).status, 403);
});

test('PUT accepts only a strict revisioned patch from an administrator in their home org', async () => {
    const body = { revision, enabled: false, frameworks: { iso27001: false } };
    assert.equal((await put('reader', body)).status, 403);
    assert.equal((await put('foreign-admin', body)).status, 403);
    assert.equal((await put('admin-a', { ...body, organizationId: 'org-b' })).status, 400);
    assert.equal((await put('admin-a', { ...body, frameworks: { gdpr: 'false' } })).status, 400);
    const saved = await put('admin-a', body);
    assert.equal(saved.status, 200);
    assert.deepEqual(writes, [{ orgId: 'org-a', patch: body, actorId: 'admin-a' }]);
});
