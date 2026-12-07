/**
 * The administrator's side (driveAdmin.mts): saving a provider's policy (audited, groups of the organisation only),
 * counts per shared location, a removed location taking its connections with it, and the kill switch switching the
 * provider off and removing every connection of it in that organisation only.
 *
 * Run: cd server && node --test core/documents/drives/driveAdmin.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld } = require('./driveFakes.testkit');
const a = require('./driveAdmin.mts');
const c = require('./driveConnect.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
const BEN = { userId: 'ben', orgId: 'org_a' };

let w;
beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    for (const uid of ['ann', 'ben']) {
        w.nc.tree(uid, { '/Team Finance': { folder: true, mountType: 'group' }, '/Sales': { folder: true, mountType: 'group' }, '/Mine': { folder: true } });
    }
});

const body = (over = {}) => ({ provider: 'nextcloud', enabled: true, allowOwnFolders: false, ownAccess: 'read', locations: [], ...over });

test('the default view is everything off, SharePoint not available', async () => {
    const view = await a.adminView(w.deps, 'org_a');
    assert.equal(view.providers.nextcloud.enabled, false);
    assert.equal(view.providers.onedrive.enabled, false);
    assert.equal(view.sharepointAvailable, false);
});

test('saving: locations get ids, groups must be the organisation\'s, the change is audited without paths', async () => {
    const saved = await a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [{ label: 'Finance', access: 'read', audience: { mode: 'groups', groupIds: ['g_finance'] }, path: '/Team Finance' }],
    }));
    const loc = saved.providers.nextcloud.locations[0];
    assert.ok(loc.id.startsWith('loc_'));
    assert.equal(loc.path, '/Team Finance');
    assert.equal(loc.connectedPeople, 0);
    const audit = w.audits.find((x) => x.action === 'drive.policy.update');
    assert.equal(audit.actor, 'admin1');
    assert.ok(!JSON.stringify(audit).includes('Team Finance'));
    await assert.rejects(() => a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [{ label: 'X', access: 'read', audience: { mode: 'groups', groupIds: ['g_other'] }, path: '/Sales' }],
    })), (e) => e.status === 400, 'a group of another organisation');
});

test('connected-people counts, and a removed location takes its connections with it', async () => {
    const saved = await a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [
            { label: 'Finance', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Team Finance' },
            { label: 'Sales', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Sales' },
        ],
    }));
    const [fin, sales] = saved.providers.nextcloud.locations;
    await c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: fin.id });
    await c.connect(w.deps, BEN, { provider: 'nextcloud', locationId: fin.id });
    await c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: sales.id });
    assert.equal((await a.adminView(w.deps, 'org_a')).providers.nextcloud.locations[0].connectedPeople, 2);
    const after = await a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [{ id: sales.id, label: 'Sales team', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Sales' }],
    }));
    assert.equal(after.removedConnections, 2);
    assert.deepEqual([...w.store.rows.values()].map((r) => r.locationId), [sales.id]);
    assert.equal(after.providers.nextcloud.locations[0].label, 'Sales team');
    assert.deepEqual(w.previewCalls.at(-1), ['purgeLocations', 'org_a', 'nextcloud', [fin.id]], 'the converter\'s pictures of its folders go too');
});

test('a location pointed at another folder takes the connections made to its old folder with it; a renamed one keeps them', async () => {
    const saved = await a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [
            { label: 'Team', access: 'read_write', audience: { mode: 'everyone', groupIds: [] }, path: '/Team Finance' },
            { label: 'Sales', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Sales' },
        ],
    }));
    const [team, sales] = saved.providers.nextcloud.locations;
    await c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: team.id });
    await c.connect(w.deps, BEN, { provider: 'nextcloud', locationId: team.id });
    await c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: sales.id });
    const after = await a.adminSave(w.deps, 'org_a', 'admin1', body({
        locations: [
            { id: team.id, label: 'Team', access: 'read_write', audience: { mode: 'everyone', groupIds: [] }, path: '/Mine' },
            { id: sales.id, label: 'Sales team', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Sales' },
        ],
    }));
    assert.equal(after.removedConnections, 2);
    assert.deepEqual([...w.store.rows.values()].map((r) => r.locationId), [sales.id]);
    assert.equal(after.providers.nextcloud.locations[0].id, team.id, 'the location keeps its id');
    assert.equal(after.providers.nextcloud.locations[0].path, '/Mine');
    assert.deepEqual(w.previewCalls.at(-1), ['purgeLocations', 'org_a', 'nextcloud', [team.id]], 'the pictures of the old folder go too');
});

test('the kill switch: the provider goes off and every connection of it in this organisation is removed', async () => {
    await a.adminSave(w.deps, 'org_a', 'admin1', body({ allowOwnFolders: true }));
    await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Mine' });
    await c.connect(w.deps, BEN, { provider: 'nextcloud', path: '/Mine' });
    w.store.rows.set('dc_other_org', { id: 'dc_other_org', organizationId: 'org_b', userId: 'zed', provider: 'nextcloud', kind: 'own', locationId: null, target: { path: '/x' }, targetKey: '/x', label: 'x', access: 'read' });
    const out = await a.adminDisconnectAll(w.deps, 'org_a', 'admin1', 'nextcloud');
    assert.equal(out.removedConnections, 2);
    assert.equal(out.providers.nextcloud.enabled, false);
    assert.deepEqual([...w.store.rows.keys()], ['dc_other_org']);
    const kill = w.audits.find((x) => x.action === 'drive.policy.disconnect_all');
    assert.deepEqual(kill.newV, { provider: 'nextcloud', removedConnections: 2 });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Mine' }), (e) => e.code === 'drive_provider_off');
    assert.ok(w.previewCalls.some((x) => x[0] === 'purgeOrgProvider' && x[1] === 'org_a' && x[2] === 'nextcloud'));
});
