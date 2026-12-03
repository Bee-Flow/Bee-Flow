/**
 * The organisation's folder policy (drivePolicy.mts): off by default, paths that cannot leave their folder, ids that
 * are opaque, locations checked per provider and against the organisation's own groups, audit rows without paths,
 * and a stored policy that cannot be read refusing rather than allowing.
 *
 * Run: cd server && node --test core/documents/drives/drivePolicy.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const p = require('./drivePolicy.mts');

const noGroups = new Set();

test('a missing policy is everything off', async () => {
    const policy = await p.getDrivePolicy('org_a', { configStore: { getSecret: async () => null, setSecret: async () => {} }, logAccessAudit: async () => {} });
    for (const provider of p.DRIVE_PROVIDERS) {
        assert.deepEqual(policy.providers[provider], { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] });
    }
});

test('a stored policy that cannot be read refuses with a 503, never "allowed"', async () => {
    const deps = { configStore: { getSecret: async () => '{not json', setSecret: async () => {} }, logAccessAudit: async () => {} };
    await assert.rejects(() => p.getDrivePolicy('org_a', deps), (e) => e.status === 503 && e.code === 'drive_policy_unreadable');
});

test('normaliseNcPath: rooted and tidy; traversal, backslashes and control characters are refused', () => {
    assert.equal(p.normaliseNcPath('Clients//2026/'), '/Clients/2026');
    assert.equal(p.normaliseNcPath('/'), '/');
    for (const bad of ['/a/../b', '..', '/a/./b', 'a\\b', '/a\u0000b', '', '   ', 42, null, `/${'x'.repeat(600)}`]) {
        assert.equal(p.normaliseNcPath(bad), null, String(bad).slice(0, 20));
    }
});

test('ncPathInside: the folder itself and what is below it, never a sibling with the same prefix', () => {
    assert.ok(p.ncPathInside('/Team', '/Team'));
    assert.ok(p.ncPathInside('/Team', '/Team/a/b'));
    assert.ok(!p.ncPathInside('/Team', '/Teamwork'));
    assert.ok(p.ncPathInside('/', '/anything'));
});

test('isOpaqueId: provider ids only, no slashes, dots-only or other characters', () => {
    assert.ok(p.isOpaqueId('01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K'));
    assert.ok(p.isOpaqueId('D4648F06C91D9D3D!54927'));
    assert.ok(p.isOpaqueId('b!x-y_z.1'));
    for (const bad of ['', '..', '.', 'a/b', 'a?b', 'a b', 'a%2Fb', 'x'.repeat(501), 7]) assert.ok(!p.isOpaqueId(bad), String(bad));
});

test('normaliseLocations: ids minted for new locations, known ids kept, targets checked per provider', () => {
    const current = { ...p.OFF, locations: [{ id: 'loc_known', label: 'Old', access: 'read', audience: { mode: 'everyone', groupIds: [] }, target: { path: '/Old' } }] };
    const out = p.normaliseLocations('nextcloud', [
        { id: 'loc_known', label: 'Team', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: 'Team Finance/' },
        { label: 'Sales', access: 'read_write', audience: { mode: 'groups', groupIds: ['g_sales', 'g_sales'] }, path: '/Sales' },
    ], current, new Set(['g_sales']));
    assert.equal(out[0].id, 'loc_known');
    assert.deepEqual(out[0].target, { path: '/Team Finance' });
    assert.ok(out[1].id.startsWith('loc_'));
    assert.deepEqual(out[1].audience, { mode: 'groups', groupIds: ['g_sales'] });
    const od = p.normaliseLocations('onedrive', [{ label: 'Plans', access: 'read', audience: { mode: 'everyone', groupIds: [] }, driveId: 'b!drive', itemId: '01ITEM' }], p.OFF, noGroups);
    assert.deepEqual(od[0].target, { driveId: 'b!drive', itemId: '01ITEM' });
});

test('normaliseLocations refuses an unknown id, a foreign group, the Nextcloud root, a traversal, a duplicate and a mixed target', () => {
    const base = { label: 'X', access: 'read', audience: { mode: 'everyone', groupIds: [] } };
    const cases = [
        ['nextcloud', [{ ...base, id: 'loc_other', path: '/X' }], 'drive_location_unknown'],
        ['nextcloud', [{ ...base, path: '/X', audience: { mode: 'groups', groupIds: ['g_elsewhere'] } }], 'drive_location_invalid'],
        ['nextcloud', [{ ...base, path: '/X', audience: { mode: 'groups', groupIds: [] } }], 'drive_location_invalid'],
        ['nextcloud', [{ ...base, path: '/' }], 'drive_location_invalid'],
        ['nextcloud', [{ ...base, path: '/a/../b' }], 'drive_location_invalid'],
        ['nextcloud', [{ ...base, path: '/X' }, { ...base, path: 'X/' }], 'drive_location_duplicate'],
        ['nextcloud', [{ ...base, path: '/X', driveId: 'd' }], 'drive_location_invalid'],
        ['onedrive', [{ ...base, driveId: 'd', itemId: 'a/b' }], 'drive_location_invalid'],
        ['onedrive', [{ ...base, path: '/X', driveId: 'd', itemId: 'i' }], 'drive_location_invalid'],
    ];
    for (const [provider, input, code] of cases) {
        assert.throws(() => p.normaliseLocations(provider, input, p.OFF, new Set(['g_sales'])), (e) => e.status === 400 && e.code === code, `${provider} ${JSON.stringify(input)}`);
    }
});

test('visibleLocations and connectionStatus follow the switches, the list and the audience', () => {
    const loc = (id, audience) => ({ id, label: id, access: 'read', audience, target: { path: `/${id}` } });
    const pp = { enabled: true, allowOwnFolders: false, ownAccess: 'read', locations: [loc('all', { mode: 'everyone', groupIds: [] }), loc('sales', { mode: 'groups', groupIds: ['g_sales'] })] };
    assert.deepEqual(p.visibleLocations(pp, noGroups).map((l) => l.id), ['all']);
    assert.deepEqual(p.visibleLocations(pp, new Set(['g_sales'])).map((l) => l.id), ['all', 'sales']);
    assert.deepEqual(p.visibleLocations({ ...pp, enabled: false }, new Set(['g_sales'])), []);
    assert.equal(p.connectionStatus({ kind: 'own', locationId: null }, pp, noGroups), 'own_not_allowed');
    assert.equal(p.connectionStatus({ kind: 'own', locationId: null }, { ...pp, allowOwnFolders: true }, noGroups), 'ok');
    assert.equal(p.connectionStatus({ kind: 'location', locationId: 'sales' }, pp, noGroups), 'not_in_audience');
    assert.equal(p.connectionStatus({ kind: 'location', locationId: 'gone' }, pp, noGroups), 'location_removed');
    assert.equal(p.connectionStatus({ kind: 'location', locationId: 'all' }, { ...pp, enabled: false }, noGroups), 'provider_off');
});

test('clampAccess never grants more than the policy', () => {
    assert.equal(p.clampAccess('read_write', 'read'), 'read');
    assert.equal(p.clampAccess('read_write', 'read_write'), 'read_write');
    assert.equal(p.clampAccess(undefined, 'read_write'), 'read');
});

test('saveDrivePolicy stores under the organisation key and audits without paths or drive ids', async () => {
    const stored = new Map();
    const audits = [];
    const deps = {
        configStore: { getSecret: async (k) => stored.get(k), setSecret: async (k, v) => { stored.set(k, v); } },
        logAccessAudit: async (...a) => { audits.push(a); },
    };
    const policy = await p.getDrivePolicy('org_a', deps);
    const before = policy.providers.nextcloud;
    policy.providers.nextcloud = { enabled: true, allowOwnFolders: true, ownAccess: 'read', locations: [{ id: 'loc_1', label: 'Team', access: 'read', audience: { mode: 'groups', groupIds: ['g1'] }, target: { path: '/Secret Team Path' } }] };
    await p.saveDrivePolicy(policy, { orgId: 'org_a', actorId: 'admin1', provider: 'nextcloud', before }, deps);
    assert.ok(stored.has('org_org_a_drive_policy'));
    assert.equal(audits.length, 1);
    const [action, targetType, targetId, actor, , after, orgId] = audits[0];
    assert.deepEqual([action, targetType, targetId, actor, orgId], ['drive.policy.update', 'organization', 'org_a', 'admin1', 'org_a']);
    assert.ok(!JSON.stringify(audits[0]).includes('Secret Team Path'), 'no path in the audit row');
    assert.deepEqual(after.locations, [{ id: 'loc_1', access: 'read', audience: 'groups', groups: 1 }]);
    assert.ok(!JSON.stringify(audits[0]).includes('Team'), 'no label in the audit row');
    const again = await p.getDrivePolicy('org_a', deps);
    assert.equal(again.providers.nextcloud.locations[0].target.path, '/Secret Team Path');
    assert.equal(again.updatedBy, 'admin1');
});
