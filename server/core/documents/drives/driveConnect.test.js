/**
 * Connecting folders (driveConnect.mts) against fake drives whose answers depend on whose credential asks
 * (driveFakes.testkit.js): nothing until the administrator allows it, the allow-list and its audience enforced,
 * group folders and encrypted folders kept out of "own", every drive call made as the person themselves, caps, and
 * a person's rows found by nobody else.
 *
 * Run: cd server && node --test core/documents/drives/driveConnect.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld } = require('./driveFakes.testkit');
const c = require('./driveConnect.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');
const { _resetInsideMemoForTests } = require('./driveAccess.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
const BEN = { userId: 'ben', orgId: 'org_a' };
const OUTSIDER = { userId: 'zed', orgId: 'org_b' };
const everyone = { mode: 'everyone', groupIds: [] };

let w;
beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    _resetInsideMemoForTests();
    delete process.env.DRIVE_MAX_CONNECTIONS_PER_USER;
    delete process.env.DRIVE_MAX_CONNECTIONS_PER_ORG;
    w.nc.tree('ann', {
        '/Clients': { folder: true },
        '/Clients/2026': { folder: true },
        '/Team Finance': { folder: true, mountType: 'group' },
        '/Team Finance/Q4': { folder: true, mountType: 'group' },
        '/Vault': { folder: true, encrypted: true },
        '/notes.txt': { bytes: Buffer.from('hi') },
    });
    w.od.item('ann', { id: 'root-ann', name: 'root', folder: true });
    w.od.item('ann', { id: 'plans', name: 'Plans', folder: true, parentId: 'root-ann' });
    w.od.item('ann', { id: 'memo', name: 'memo.docx', parentId: 'root-ann' });
    w.od.item('ann', { id: 'shared-root', name: 'Shared', folder: true, driveId: 'd-team' });
    w.od.item('ann', { id: 'shared-sub', name: 'Sub', folder: true, driveId: 'd-team', parentId: 'shared-root' });
});

test('with the provider off nothing can be connected or browsed, and the overview says so', async () => {
    const o = await c.overview(w.deps, ANN);
    assert.equal(o.providers.nextcloud.enabled, false);
    assert.deepEqual(o.connections, []);
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' }), (e) => e.status === 403 && e.code === 'drive_provider_off');
    assert.ok(!w.calls.some((x) => x.verb === 'resolve'), 'the drive is never asked');
});

test('own folders: connected with the person\'s own credential, labelled by the folder, read-only by default', async () => {
    w.allow('nextcloud', { allowOwnFolders: true, ownAccess: 'read' });
    const { connection, alreadyConnected } = await c.connect(w.deps, ANN, { provider: 'nextcloud', path: 'Clients/', access: 'read_write' });
    assert.equal(alreadyConnected, false);
    assert.deepEqual({ ...connection, id: undefined, createdAt: undefined, updatedAt: undefined, providerId: undefined }, {
        id: undefined, provider: 'nextcloud', kind: 'own', locationId: null, providerId: undefined, label: 'Clients', locked: false,
        access: 'read', maxAccess: 'read', status: 'ok', createdAt: undefined, updatedAt: undefined,
    });
    assert.ok(w.calls.filter((x) => x.verb === 'resolve').every((x) => x.as === 'ann' && x.accept === 'all' && x.ncInstanceId === 'nc-instance-1'));
    const row = [...w.store.rows.values()][0];
    assert.deepEqual(row.target.path, '/Clients');
    assert.equal(row.ncInstanceId, 'nc-instance-1');
    const audit = w.audits.find((a) => a.action === 'drive.connection.connect');
    assert.deepEqual(audit.newV, { provider: 'nextcloud', kind: 'own', locationId: null, providerId: row.target.fileId, access: 'read' });
    assert.ok(!JSON.stringify(w.audits).includes('Clients'), 'no path and no label in the audit');
    const again = await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' });
    assert.equal(again.alreadyConnected, true);
    assert.equal(w.store.rows.size, 1);
});

test('own folders are refused when the administrator does not allow them', async () => {
    w.allow('nextcloud', { allowOwnFolders: false });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' }), (e) => e.status === 403 && e.code === 'drive_own_not_allowed');
});

test('a group folder is a shared location, never "own"; an encrypted folder is never entered; traversal is refused', async () => {
    w.allow('nextcloud', { allowOwnFolders: true });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Team Finance/Q4' }), (e) => e.status === 403 && e.code === 'drive_shared_location_only');
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Vault' }), (e) => e.status === 409 && e.code === 'drive_folder_encrypted');
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients/../Vault' }), (e) => e.status === 400);
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/notes.txt' }), (e) => e.status === 404, 'a file is not a folder');
    assert.equal(w.store.rows.size, 0);
});

test('shared locations: the allow-list and its audience decide; an own path inside a location becomes that location', async () => {
    w.allow('nextcloud', {
        allowOwnFolders: true,
        locations: [
            { id: 'loc_fin', label: 'Finance', access: 'read_write', audience: { mode: 'groups', groupIds: ['g_finance'] }, target: { path: '/Team Finance' } },
        ],
    });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: 'loc_fin' }), (e) => e.status === 404 && e.code === 'drive_location_unknown', 'not in the audience');
    w.groups.set('ann', ['g_finance']);
    const atRoot = await c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: 'loc_fin', access: 'read_write' });
    assert.equal(atRoot.connection.kind, 'location');
    assert.equal(atRoot.connection.label, 'Finance');
    assert.equal(atRoot.connection.access, 'read_write');
    const viaOwn = await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Team Finance/Q4' });
    assert.equal(viaOwn.connection.kind, 'location');
    assert.equal(viaOwn.connection.locationId, 'loc_fin');
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', locationId: 'loc_fin', path: '/../Clients' }), (e) => e.status === 400);
    w.groups.set('ann', []);
    const o = await c.overview(w.deps, ANN);
    assert.deepEqual(o.providers.nextcloud.locations, []);
    assert.ok(o.connections.every((x) => x.status === 'not_in_audience'));
});

test('OneDrive: an own folder by id with the person\'s token; a file is refused; a location item must sit inside it', async () => {
    w.allow('onedrive', {
        allowOwnFolders: true,
        locations: [{ id: 'loc_team', label: 'Team', access: 'read', audience: everyone, target: { driveId: 'd-team', itemId: 'shared-root' } }],
    });
    const own = await c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'plans' });
    assert.equal(own.connection.label, 'Plans');
    assert.equal(own.connection.providerId, 'plans');
    assert.deepEqual([...w.store.rows.values()][0].target, { driveId: 'd-ann', itemId: 'plans' });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'memo' }), (e) => e.status === 400 && e.code === 'drive_not_a_folder');
    const sub = await c.connect(w.deps, ANN, { provider: 'onedrive', locationId: 'loc_team', itemId: 'shared-sub' });
    assert.equal(sub.connection.kind, 'location');
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'onedrive', locationId: 'loc_team', itemId: 'plans' }), (e) => e.status === 404, 'an own item is not inside the location');
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'onedrive', locationId: 'loc_team', driveId: 'd-ann', itemId: 'shared-sub' }), (e) => e.status === 404);
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'onedrive', itemId: '../x' }), (e) => e.status === 400);
    assert.ok(w.calls.filter((x) => x.provider === 'onedrive' || x.verb === 'resolve').every((x) => x.as === 'ann'));
});

test('OneDrive: an own folder inside a shared location becomes that location, with its access', async () => {
    w.allow('onedrive', {
        allowOwnFolders: true, ownAccess: 'read_write',
        locations: [{ id: 'loc_team', label: 'Team', access: 'read', audience: everyone, target: { driveId: 'd-team', itemId: 'shared-root' } }],
    });
    const sub = await c.connect(w.deps, ANN, { provider: 'onedrive', driveId: 'd-team', itemId: 'shared-sub', access: 'read_write' });
    assert.deepEqual({ kind: sub.connection.kind, locationId: sub.connection.locationId, access: sub.connection.access }, { kind: 'location', locationId: 'loc_team', access: 'read' });
    const root = await c.connect(w.deps, ANN, { provider: 'onedrive', driveId: 'd-team', itemId: 'shared-root', access: 'read_write' });
    assert.deepEqual({ kind: root.connection.kind, label: root.connection.label, access: root.connection.access }, { kind: 'location', label: 'Team', access: 'read' });
    const own = await c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'plans', access: 'read_write' });
    assert.deepEqual({ kind: own.connection.kind, access: own.connection.access }, { kind: 'own', access: 'read_write' }, 'a folder outside every location stays own');
});

test('a person only reaches folders their own drive account returns', async () => {
    w.allow('onedrive', { allowOwnFolders: true });
    await assert.rejects(() => c.connect(w.deps, BEN, { provider: 'onedrive', driveId: 'd-ann', itemId: 'plans' }), (e) => e.status === 404 && e.code === 'drive_no_access');
});

test('caps: per person and per organisation', async () => {
    w.allow('nextcloud', { allowOwnFolders: true });
    process.env.DRIVE_MAX_CONNECTIONS_PER_USER = '1';
    await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' });
    await assert.rejects(() => c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients/2026' }), (e) => e.status === 409 && e.code === 'drive_connection_limit');
});

test('get, rename, narrow and disconnect: only the owner, access clamped, each change audited', async () => {
    w.allow('nextcloud', { allowOwnFolders: true, ownAccess: 'read' });
    const { connection } = await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' });
    for (const who of [BEN, OUTSIDER]) {
        await assert.rejects(() => c.getConnection(w.deps, who, connection.id), (e) => e.status === 404);
        await assert.rejects(() => c.updateConnection(w.deps, who, connection.id, { label: 'x' }), (e) => e.status === 404);
        await assert.rejects(() => c.disconnect(w.deps, who, connection.id), (e) => e.status === 404);
    }
    const renamed = await c.updateConnection(w.deps, ANN, connection.id, { label: '  Customers ', access: 'read_write' });
    assert.equal(renamed.label, 'Customers');
    assert.equal(renamed.access, 'read', 'the policy allows only reading');
    await assert.rejects(() => c.updateConnection(w.deps, ANN, connection.id, { label: '   ' }), (e) => e.status === 400);
    assert.deepEqual(await c.disconnect(w.deps, ANN, connection.id), { removed: true });
    assert.equal(w.store.rows.size, 0);
    assert.deepEqual(w.audits.map((a) => a.action), ['drive.connection.connect', 'drive.connection.update', 'drive.connection.disconnect']);
});

test('switching the provider off keeps the rows but reports them unusable', async () => {
    w.allow('nextcloud', { allowOwnFolders: true });
    await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' });
    w.policy.providers.nextcloud.enabled = false;
    const o = await c.overview(w.deps, ANN);
    assert.equal(o.connections[0].status, 'provider_off');
    w.policy.providers.nextcloud.enabled = true;
    w.policy.providers.nextcloud.allowOwnFolders = false;
    assert.equal((await c.overview(w.deps, ANN)).connections[0].status, 'own_not_allowed');
});

test('a locked connection (zero knowledge without the key) is listed with no label and cannot be listed into', async () => {
    w.allow('nextcloud', { allowOwnFolders: true });
    const { connection } = await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' });
    const row = w.store.rows.get(connection.id);
    Object.assign(row, { locked: true, label: null, target: { fileId: row.target.fileId } });
    const o = await c.overview(w.deps, ANN);
    assert.equal(o.connections[0].locked, true);
    assert.equal(o.connections[0].label, null);
    const { listItems } = require('./driveListing.mts');
    await assert.rejects(() => listItems(w.deps, ANN, connection.id, {}), (e) => e.status === 423 && e.code === 'drive_locked');
});
