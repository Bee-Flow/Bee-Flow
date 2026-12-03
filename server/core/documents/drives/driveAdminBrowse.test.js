/**
 * The administrator's folder picker (driveAdminBrowse.mts) against fake drives (driveFakes.testkit.js): the folders
 * the administrator's own drive account reaches, whatever the policy says today, with group folders marked as shared
 * and end-to-end encrypted folders never offered.
 *
 * Run: cd server && node --test core/documents/drives/driveAdminBrowse.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-admin-browse-test-secret-0123456789abcdef';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld } = require('./driveFakes.testkit');
const { adminBrowse } = require('./driveAdminBrowse.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');

const ADMIN = { userId: 'admin1', orgId: 'org_a' };

let w;
beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    delete process.env.DRIVE_LIST_PAGE_SIZE;
    w.nc.tree('admin1', {
        '/Team Finance': { folder: true, mountType: 'group' },
        '/Archive': { folder: true, mountType: 'external' },
        '/Private': { folder: true },
        '/Vault': { folder: true, encrypted: true },
        '/notes.txt': { bytes: Buffer.from('x') },
        '/Team Finance/2026': { folder: true, mountType: 'group' },
    });
});

test('Nextcloud: the administrator sees their own tree with the provider still off, folders only', async () => {
    const root = await adminBrowse(w.deps, ADMIN, { provider: 'nextcloud' });
    assert.deepEqual(root.folders.map((f) => f.name).sort(), ['Archive', 'Private', 'Team Finance', 'Vault']);
    assert.equal(root.location, null);
    assert.deepEqual(root.folder, { ref: '/' });
    assert.ok(w.calls.filter((c) => c.provider !== 'nextcloud_files' || c.verb === 'resolve').every((c) => c.as === 'admin1'), 'every call runs as the administrator');
});

test('Nextcloud: group folders and external storage are marked shared; an encrypted folder is not connectable', async () => {
    const root = await adminBrowse(w.deps, ADMIN, { provider: 'nextcloud' });
    const by = Object.fromEntries(root.folders.map((f) => [f.name, f]));
    assert.equal(by['Team Finance'].ref, '/Team Finance');
    assert.equal(by['Team Finance'].shared, true);
    assert.equal(by['Team Finance'].connectable, true);
    assert.equal(by.Archive.shared, true);
    assert.equal(by.Private.shared, undefined);
    assert.equal(by.Vault.connectable, false);
    assert.equal(by.Vault.encrypted, true);
});

test('Nextcloud: one level down, and an encrypted level is refused', async () => {
    const sub = await adminBrowse(w.deps, ADMIN, { provider: 'nextcloud', parent: '/Team Finance' });
    assert.deepEqual(sub.folders.map((f) => f.ref), ['/Team Finance/2026']);
    await assert.rejects(() => adminBrowse(w.deps, ADMIN, { provider: 'nextcloud', parent: '/Vault' }), (e) => e.status === 409 && e.code === 'drive_folder_encrypted');
    await assert.rejects(() => adminBrowse(w.deps, ADMIN, { provider: 'nextcloud', parent: '/../etc' }), (e) => e.status === 400);
});

test('Nextcloud: a long level pages with a sealed token bound to the administrator', async () => {
    process.env.DRIVE_LIST_PAGE_SIZE = '2';
    const first = await adminBrowse(w.deps, ADMIN, { provider: 'nextcloud' });
    assert.equal(first.folders.length, 2);
    assert.ok(first.nextPage);
    const second = await adminBrowse(w.deps, ADMIN, { provider: 'nextcloud', page: first.nextPage });
    assert.equal(second.folders.length, 2);
    assert.equal(second.nextPage, null);
    await assert.rejects(() => adminBrowse(w.deps, { userId: 'other', orgId: 'org_a' }, { provider: 'nextcloud', page: first.nextPage }), (e) => e.status === 400);
});

test('OneDrive: the own drive and what is shared with the administrator, with the drive id to store', async () => {
    w.od.item('admin1', { id: 'sales', name: 'Sales', folder: true, parentId: 'root' });
    w.od.item('admin1', { id: 'deck', name: 'deck.pptx', parentId: 'root' });
    w.od.item('admin1', { id: 'shared1', name: 'Board', folder: true, shared: true, driveId: 'd-other' });
    const mine = await adminBrowse(w.deps, ADMIN, { provider: 'onedrive' });
    assert.deepEqual(mine.folders.map((f) => [f.ref, f.driveId, f.name]), [['sales', 'd-admin1', 'Sales']]);
    assert.equal(mine.folder.driveId, 'd-admin1');
    const shared = await adminBrowse(w.deps, ADMIN, { provider: 'onedrive', view: 'shared' });
    assert.deepEqual(shared.folders.map((f) => [f.ref, f.driveId]), [['shared1', 'd-other']]);
});

test('a drive account the administrator has not connected is the usual 409', async () => {
    w.fail.next = Object.assign(new Error('none'), { code: 'provider_not_connected' });
    await assert.rejects(() => adminBrowse(w.deps, ADMIN, { provider: 'onedrive' }), (e) => e.status === 409 && e.code === 'drive_not_connected');
});
