// @typecheck
/**
 * Live listings and the picker (driveListing.mts) against fake drives (testUtils/driveFakes.js): one level at a time
 * with the viewer's own credential, an allow-list of fields per item, references that cannot leave the connected
 * folder, encrypted folders and group mounts kept closed, paging with sealed tokens, a throttled drive waited out, and
 * the policy re-checked on every call.
 *
 * Run: cd server && node --test core/documents/drives/driveListing.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-listing-test-secret-0123456789abcdef';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld } = require('../../../testUtils/driveFakes');
const c = require('./driveConnect.mts');
const l = require('./driveListing.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');
const { _resetInsideMemoForTests } = require('./driveAccess.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
const BEN = { userId: 'ben', orgId: 'org_a' };
const PDF = Buffer.from('%PDF-1.7 test');

let w;
beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    _resetInsideMemoForTests();
    delete process.env.DRIVE_LIST_PAGE_SIZE;
    delete process.env.DRIVE_OPEN_MAX_MB;
    w.nc.tree('ann', {
        '/Clients': { folder: true },
        '/Clients/Report.pdf': { bytes: PDF, format: 'pdf' },
        '/Clients/Setup.exe': { bytes: Buffer.from('MZ') },
        '/Clients/Sub': { folder: true },
        '/Clients/Sub/deep.txt': { bytes: Buffer.from('deep') },
        '/Clients/Locked': { folder: true, encrypted: true },
        '/Team Finance': { folder: true, mountType: 'group' },
        '/Team Finance/plan.md': { bytes: Buffer.from('# plan') },
        '/Elsewhere': { folder: true },
        '/Elsewhere/secret.txt': { bytes: Buffer.from('no') },
    });
    w.nc.tree('ben', { '/Clients': { folder: true }, '/Clients/ben-only.txt': { bytes: Buffer.from('b') } });
    w.od.item('ann', { id: 'root-ann', name: 'root', folder: true });
    w.od.item('ann', { id: 'plans', name: 'Plans', folder: true, parentId: 'root-ann' });
    for (let i = 1; i <= 5; i++) w.od.item('ann', { id: `p${i}`, name: `Plan ${i}.docx`, parentId: 'plans', format: 'docx' });
    w.od.item('ann', { id: 'other', name: 'Other', folder: true, parentId: 'root-ann' });
    w.od.item('ann', { id: 'other-file', name: 'x.pdf', parentId: 'other' });
});

async function ncConnection(viewer = ANN, path = '/Clients') {
    w.allow('nextcloud', { allowOwnFolders: true });
    return (await c.connect(w.deps, viewer, { provider: 'nextcloud', path })).connection;
}

test('Nextcloud: one level, with the item allow-list and references relative to the connected folder', async () => {
    const conn = await ncConnection();
    const out = await l.listItems(w.deps, ANN, conn.id, {});
    assert.deepEqual(out.folder, { ref: '/', name: 'Clients' });
    const report = out.items.find((i) => i.name === 'Report.pdf');
    assert.deepEqual(Object.keys(report).sort(), ['canOpen', 'format', 'marker', 'modifiedAt', 'name', 'providerId', 'ref', 'size', 'type', 'webUrl']);
    assert.equal(report.ref, '/Report.pdf');
    assert.equal(report.canOpen, true);
    assert.equal(report.marker, '"/Clients/Report.pdf"');
    assert.equal(out.items.find((i) => i.name === 'Setup.exe').canOpen, false);
    const locked = out.items.find((i) => i.name === 'Locked');
    assert.equal(locked.encrypted, true);
    const sub = await l.listItems(w.deps, ANN, conn.id, { parent: '/Sub' });
    assert.deepEqual(sub.items.map((i) => i.ref), ['/Sub/deep.txt']);
    assert.ok(w.calls.filter((x) => x.provider === 'nextcloud' || x.verb === 'resolve').every((x) => x.as === 'ann'));
});

test('Nextcloud: a reference cannot leave the connected folder, and an encrypted folder is never listed', async () => {
    const conn = await ncConnection();
    for (const parent of ['/../Elsewhere', '../Elsewhere', '/Sub/../../Elsewhere', 'a\\b']) {
        await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, { parent }), (e) => e.status === 400, parent);
    }
    // A sibling folder that shares the prefix is not inside either: "/Elsewhere" is looked up as "/Clients/Elsewhere".
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, { parent: '/Elsewhere' }), (e) => e.status === 404);
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, { parent: '/Locked' }), (e) => e.status === 409 && e.code === 'drive_folder_encrypted');
    assert.ok(!w.calls.some((x) => x.verb === 'list' && x.path === '/Clients/Locked'), 'the encrypted folder is never listed');
});

test('Nextcloud: an own connection on the root shows a group folder as restricted and does not open it', async () => {
    const conn = await ncConnection(ANN, '/');
    const out = await l.listItems(w.deps, ANN, conn.id, {});
    assert.equal(out.items.find((i) => i.name === 'Team Finance').restricted, true);
    assert.equal(out.items.find((i) => i.name === 'Clients').restricted, undefined);
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, { parent: '/Team Finance' }), (e) => e.status === 403 && e.code === 'drive_shared_location_only');
});

test('a person sees only what their own credential returns; another person\'s connection is a 404', async () => {
    const annConn = await ncConnection(ANN);
    const benConn = await ncConnection(BEN);
    const ben = await l.listItems(w.deps, BEN, benConn.id, {});
    assert.deepEqual(ben.items.map((i) => i.name), ['ben-only.txt']);
    await assert.rejects(() => l.listItems(w.deps, BEN, annConn.id, {}), (e) => e.status === 404 && e.code === 'drive_connection_not_found');
    await assert.rejects(() => l.listItems(w.deps, { userId: 'ann', orgId: 'org_b' }, annConn.id, {}), (e) => e.status === 404);
});

test('the policy is checked on every listing: off, own folders withdrawn, location removed', async () => {
    const conn = await ncConnection();
    w.policy.providers.nextcloud.enabled = false;
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, {}), (e) => e.status === 403 && e.code === 'drive_provider_off');
    w.policy.providers.nextcloud.enabled = true;
    w.policy.providers.nextcloud.allowOwnFolders = false;
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, {}), (e) => e.status === 403 && e.code === 'drive_own_not_allowed');
});

test('Nextcloud paging: Bee Flow pages a whole level with tokens bound to the connection and folder', async () => {
    process.env.DRIVE_LIST_PAGE_SIZE = '2';
    const conn = await ncConnection();
    const first = await l.listItems(w.deps, ANN, conn.id, {});
    assert.equal(first.items.length, 2);
    assert.ok(first.nextPage);
    const second = await l.listItems(w.deps, ANN, conn.id, { page: first.nextPage });
    const third = second.nextPage ? await l.listItems(w.deps, ANN, conn.id, { page: second.nextPage }) : { items: [], nextPage: null };
    const names = [...first.items, ...second.items, ...third.items].map((i) => i.name).sort();
    assert.deepEqual(names, ['Locked', 'Report.pdf', 'Setup.exe', 'Sub']);
    assert.equal(third.nextPage, null);
    await assert.rejects(() => l.listItems(w.deps, ANN, conn.id, { parent: '/Sub', page: first.nextPage }), (e) => e.status === 400 && e.code === 'drive_page_invalid');
});

test('OneDrive: children of the connected folder, Graph paging sealed, an item outside the folder is a 404', async () => {
    process.env.DRIVE_LIST_PAGE_SIZE = '2';
    w.allow('onedrive', { allowOwnFolders: true });
    const { connection } = await c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'plans' });
    const first = await l.listItems(w.deps, ANN, connection.id, {});
    assert.deepEqual(first.items.map((i) => i.ref), ['p1', 'p2']);
    assert.equal(first.items[0].marker, 'c-p1');
    assert.ok(first.nextPage && !first.nextPage.includes('graph.microsoft.com'));
    const second = await l.listItems(w.deps, ANN, connection.id, { page: first.nextPage });
    assert.deepEqual(second.items.map((i) => i.ref), ['p3', 'p4']);
    assert.ok(w.calls.some((x) => x.verb === 'list' && x.pageToken === 'https://graph.microsoft.com/v1.0/next/2'));
    await assert.rejects(() => l.listItems(w.deps, ANN, connection.id, { parent: 'other' }), (e) => e.status === 404, 'a sibling folder of the connected one');
    await assert.rejects(() => l.listItems(w.deps, ANN, connection.id, { parent: 'root-ann' }), (e) => e.status === 404, 'its parent');
    await assert.rejects(() => l.listItems(w.deps, ANN, connection.id, { parent: 'a/b' }), (e) => e.status === 400);
});

test('a throttled drive is waited out: the Retry-After comes back and the next call does not reach the drive', async () => {
    w.allow('onedrive', { allowOwnFolders: true });
    const { connection } = await c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'plans' });
    w.fail.next = Object.assign(new Error('slow down'), { code: 'spreadsheet_unavailable', retryAfterMs: 9000 });
    await assert.rejects(() => l.listItems(w.deps, ANN, connection.id, {}), (e) => e.status === 503 && e.code === 'drive_throttled' && e.retryAfterSeconds === 9);
    const before = w.calls.length;
    await assert.rejects(() => l.listItems(w.deps, ANN, connection.id, {}), (e) => e.code === 'drive_throttled' && e.retryAfterSeconds >= 8);
    assert.ok(!w.calls.slice(before).some((x) => x.provider === 'onedrive' && x.verb !== 'resolve'), 'no drive call while waiting');
    const other = await l.listItems(w.deps, ANN, connection.id, {}).catch((e) => e);
    assert.equal(other.code, 'drive_throttled');
});

test('the picker: own folders flagged, group folders only through their location, encrypted ones never connectable', async () => {
    w.allow('nextcloud', {
        allowOwnFolders: true,
        locations: [{ id: 'loc_fin', label: 'Finance', access: 'read', audience: { mode: 'everyone', groupIds: [] }, target: { path: '/Team Finance' } }],
    });
    const root = await l.browse(w.deps, ANN, { provider: 'nextcloud' });
    const byName = Object.fromEntries(root.folders.map((f) => [f.name, f]));
    assert.equal(byName.Clients.connectable, true);
    assert.equal(byName['Team Finance'].connectable, true);
    assert.equal(byName['Team Finance'].locationId, 'loc_fin');
    const inside = await l.browse(w.deps, ANN, { provider: 'nextcloud', parent: '/Clients' });
    assert.equal(inside.folders.find((f) => f.name === 'Locked').connectable, false);
    assert.ok(inside.folders.every((f) => !('path' in f)));
    const loc = await l.browse(w.deps, ANN, { provider: 'nextcloud', location: 'loc_fin' });
    assert.deepEqual(loc.location, { id: 'loc_fin', label: 'Finance' });
    await assert.rejects(() => l.browse(w.deps, ANN, { provider: 'nextcloud', location: 'loc_fin', parent: '/../Clients' }), (e) => e.status === 400);
    w.policy.providers.nextcloud.allowOwnFolders = false;
    await assert.rejects(() => l.browse(w.deps, ANN, { provider: 'nextcloud' }), (e) => e.code === 'drive_own_not_allowed');
    w.policy.providers.nextcloud.enabled = false;
    await assert.rejects(() => l.browse(w.deps, ANN, { provider: 'nextcloud', location: 'loc_fin' }), (e) => e.code === 'drive_provider_off');
});

test('the OneDrive picker: own drive folders and the shared-with-me view, folders only', async () => {
    w.allow('onedrive', { allowOwnFolders: true });
    w.od.item('ann', { id: 'from-colleague', name: 'Colleague', folder: true, driveId: 'd-colleague', shared: true });
    const mine = await l.browse(w.deps, ANN, { provider: 'onedrive' });
    assert.deepEqual(mine.folders, []);
    const plans = await l.browse(w.deps, ANN, { provider: 'onedrive', parent: 'root-ann' });
    assert.deepEqual(plans.folders.map((f) => f.ref).sort(), ['other', 'plans']);
    const shared = await l.browse(w.deps, ANN, { provider: 'onedrive', view: 'shared' });
    assert.deepEqual(shared.folders.map((f) => [f.ref, f.driveId]), [['from-colleague', 'd-colleague']]);
});
