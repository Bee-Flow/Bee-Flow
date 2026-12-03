// @typecheck
/**
 * /api/org/drive-policy over HTTP (routes/orgDrivePolicy.mts): organisation admins only, on their own organisation;
 * a closed body; the save and the kill switch reach the core with the admin's organisation and id.
 *
 * Run: cd server && node --test routes/orgDrivePolicy.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testUtils/routeHarness');
h.recordDb();
const { driveWorld } = require('../core/documents/drives/driveFakes.testkit');
const { makeOrgDrivePolicyRouter } = require('./orgDrivePolicy.mts');

const ADMIN = { id: 'admin1', organizationId: 'org_a', orgRole: 'org_admin', role: 'user' };
const MEMBER = { id: 'ann', organizationId: 'org_a', orgRole: 'member', role: 'user' };

let w;
// The real gate needs a database; this stand-in has its contract: org admins pass with req.primaryOrgId, others 403.
const requirePrimaryOrgAdmin = () => (req, res, next) => {
    if (!req.session?.isAuthenticated) return res.status(401).json({ error: 'Not authenticated' });
    if (req.session.user.orgRole !== 'org_admin') return res.status(403).json({ error: 'Organization admin access required' });
    req.primaryOrgId = req.session.user.organizationId;
    return next();
};
// The caller's own organisation: a platform admin working on another organisation names it with ?orgId=.
const homeOrgOf = async (req) => req.session.user.homeOrgId || req.session.user.organizationId;
const PLATFORM = { id: 'root1', organizationId: 'org_a', homeOrgId: 'org_home', orgRole: 'org_admin', role: 'admin' };
const api = h.serve('/api/org/drive-policy', makeOrgDrivePolicyRouter({ requirePrimaryOrgAdmin, homeOrgOf, drive: () => w.deps }));
after(() => api.close());
beforeEach(() => { w = driveWorld(); delete process.env.DRIVE_CONNECTIONS_ENABLED; });

const policy = (over = {}) => ({ provider: 'nextcloud', enabled: true, allowOwnFolders: true, ownAccess: 'read', locations: [], ...over });

test('members and anonymous callers are refused on every verb, and nothing is stored', async () => {
    assert.equal((await api.call('GET', '/api/org/drive-policy', { user: MEMBER })).status, 403);
    assert.equal((await api.call('PUT', '/api/org/drive-policy', { user: MEMBER, body: policy() })).status, 403);
    assert.equal((await api.call('POST', '/api/org/drive-policy/disconnect-all', { user: MEMBER, body: { provider: 'nextcloud' } })).status, 403);
    assert.equal((await api.call('GET', '/api/org/drive-policy/browse?provider=nextcloud', { user: MEMBER })).status, 403);
    assert.equal((await api.call('GET', '/api/org/drive-policy', { user: null })).status, 401);
    assert.equal(w.audits.length, 0);
});

test('GET answers the default (everything off); PUT saves for the admin\'s own organisation and is audited', async () => {
    const get = await api.call('GET', '/api/org/drive-policy', { user: ADMIN });
    assert.equal(get.status, 200);
    assert.equal(get.body.providers.nextcloud.enabled, false);
    const put = await api.call('PUT', '/api/org/drive-policy', { user: ADMIN, body: policy({ locations: [{ label: 'Team', path: '/Team' }] }) });
    assert.equal(put.status, 200, put.text);
    assert.equal(put.body.providers.nextcloud.enabled, true);
    assert.equal(put.body.providers.nextcloud.locations[0].audience.mode, 'everyone');
    assert.deepEqual(w.audits.map((a) => [a.action, a.actor, a.orgId]), [['drive.policy.update', 'admin1', 'org_a']]);
});

test('PUT refuses unknown keys, SharePoint, a missing switch and an invalid location with a 400', async () => {
    const bad = [
        { ...policy(), surprise: 1 },
        policy({ provider: 'sharepoint' }),
        { provider: 'nextcloud' },
        policy({ locations: [{ label: 'X', path: '/a/../b' }] }),
        policy({ locations: [{ label: '', path: '/a' }] }),
        policy({ locations: [{ label: 'X', path: '/a', audience: { mode: 'groups', groupIds: ['g_other'] } }] }),
    ];
    for (const body of bad) assert.equal((await api.call('PUT', '/api/org/drive-policy', { user: ADMIN, body })).status, 400, JSON.stringify(body));
    assert.equal(w.audits.length, 0);
});

test('the kill switch switches the provider off and reports what it removed', async () => {
    await api.call('PUT', '/api/org/drive-policy', { user: ADMIN, body: policy() });
    const res = await api.call('POST', '/api/org/drive-policy/disconnect-all', { user: ADMIN, body: { provider: 'nextcloud' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.providers.nextcloud.enabled, false);
    assert.equal(res.body.removedConnections, 0);
    assert.ok(w.audits.some((a) => a.action === 'drive.policy.disconnect_all'));
    assert.equal((await api.call('POST', '/api/org/drive-policy/disconnect-all', { user: ADMIN, body: { provider: 'sharepoint' } })).status, 400);
});

test('the folder picker lists the admin\'s own drive with the provider still off, and only in their own organisation', async () => {
    w.nc.tree('admin1', { '/Team Finance': { folder: true, mountType: 'group' }, '/Vault': { folder: true, encrypted: true } });
    const res = await api.call('GET', '/api/org/drive-policy/browse?provider=nextcloud', { user: ADMIN });
    assert.equal(res.status, 200, res.text);
    const team = res.body.folders.find((f) => f.name === 'Team Finance');
    assert.deepEqual({ ref: team.ref, shared: team.shared, connectable: team.connectable }, { ref: '/Team Finance', shared: true, connectable: true });
    assert.equal(res.body.folders.find((f) => f.name === 'Vault').connectable, false);
    assert.equal(w.audits.length, 0, 'a listing changes nothing and is not audited');
    const elsewhere = await api.call('GET', '/api/org/drive-policy/browse?provider=nextcloud', { user: PLATFORM });
    assert.equal(elsewhere.status, 409);
    assert.equal(elsewhere.body.code, 'drive_browse_own_org_only');
    assert.equal((await api.call('GET', '/api/org/drive-policy/browse?provider=sharepoint', { user: ADMIN })).status, 400);
    assert.equal((await api.call('GET', '/api/org/drive-policy/browse?provider=nextcloud&surprise=1', { user: ADMIN })).status, 400);
});

test('a throttled drive in the folder picker answers 503 with the Retry-After', async () => {
    w.fail.next = Object.assign(new Error('slow'), { code: 'spreadsheet_unavailable', retryAfterMs: 6000 });
    const res = await api.call('GET', '/api/org/drive-policy/browse?provider=onedrive', { user: ADMIN });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '6');
    assert.deepEqual(res.body.details, { retryAfterSeconds: 6 });
});
