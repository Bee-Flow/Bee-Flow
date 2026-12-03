/**
 * The notes of the converter's pictures of drive files (drivePreviewIndex.mts): noted per viewer and connection,
 * deleted on disconnect, on the kill switch and past DRIVE_PREVIEW_CACHE_HOURS, never while another noted file of
 * the same viewer has the same bytes, and never a picture of another person.
 *
 * Run: cd server && node --test core/documents/drives/drivePreviewIndex.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDrivePreviewIndex, rowKey } = require('./drivePreviewIndex.mts');

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function world({ ttl = 24 } = {}) {
    const rows = new Map();
    const files = new Set();
    let clock = 1_000_000;
    const index = createDrivePreviewIndex({
        mutate: async (key, fn) => { rows.set(key, fn(rows.get(key) ?? null)); },
        listRowKeys: async (prefix) => [...rows.keys()].filter((k) => k.startsWith(prefix)),
        storage: {
            listDated: async (prefix) => [...files].filter((k) => k.startsWith(prefix)).map((key) => ({ key, lastModified: new Date(0) })),
            deleteFile: async (key) => { files.delete(key); },
        },
        ttlHours: () => ttl,
        now: () => clock,
    });
    const picture = (user, sha) => { const key = `users/${user}/previews/${sha}-lo1.pdf`; files.add(key); return key; };
    return { index, rows, files, picture, tick: (ms) => { clock += ms; } };
}

test('disconnecting a folder deletes the pictures noted for it, and only those', async () => {
    const w = world();
    const a = w.picture('ann', SHA_A);
    const b = w.picture('ann', SHA_B);
    const other = w.picture('ben', SHA_A);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_2', provider: 'onedrive', sha: SHA_B });
    assert.equal(await w.index.purgeConnection('org_a', 'dc_1'), 1);
    assert.ok(!w.files.has(a));
    assert.ok(w.files.has(b), 'another folder keeps its picture');
    assert.ok(w.files.has(other), 'another person\'s picture of the same bytes stays');
    assert.deepEqual(w.rows.get(rowKey('org_a')).notes.map((n) => n.connectionId), ['dc_2']);
});

test('a picture another noted file of the same viewer still needs is kept', async () => {
    const w = world();
    const a = w.picture('ann', SHA_A);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_2', provider: 'nextcloud', sha: SHA_A });
    await w.index.purgeConnection('org_a', 'dc_1');
    assert.ok(w.files.has(a));
    await w.index.purgeOrgProvider('org_a', 'nextcloud');
    assert.ok(!w.files.has(a));
});

test('the kill switch deletes every picture of that provider in the organisation', async () => {
    const w = world();
    const a = w.picture('ann', SHA_A);
    const b = w.picture('ben', SHA_B);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    await w.index.note('org_a', { userId: 'ben', connectionId: 'dc_9', provider: 'nextcloud', sha: SHA_B });
    assert.equal(await w.index.purgeOrgProvider('org_a', 'onedrive'), 1);
    assert.ok(!w.files.has(a));
    assert.ok(w.files.has(b));
});

test('the sweep deletes pictures older than the setting, in every organisation', async () => {
    const w = world({ ttl: 2 });
    const old = w.picture('ann', SHA_A);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    w.tick(60 * 60 * 1000);
    const fresh = w.picture('cas', SHA_B);
    await w.index.note('org_b', { userId: 'cas', connectionId: 'dc_5', provider: 'onedrive', sha: SHA_B });
    w.tick(61 * 60 * 1000);
    assert.equal(await w.index.sweep(), 1);
    assert.ok(!w.files.has(old));
    assert.ok(w.files.has(fresh));
});

test('with the setting at 0 the picture is deleted right away and nothing is noted', async () => {
    const w = world({ ttl: 0 });
    const a = w.picture('ann', SHA_A);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    assert.ok(!w.files.has(a));
    assert.equal(w.rows.size, 0);
});

test('a note that is not an id and a hash is ignored', async () => {
    const w = world();
    await w.index.note('org_a', { userId: '../x', connectionId: 'dc_1', provider: 'onedrive', sha: SHA_A });
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'onedrive', sha: 'nothex' });
    assert.equal(w.rows.size, 0);
});

test('removing shared locations deletes the pictures of folders inside them', async () => {
    const w = world();
    const a = w.picture('ann', SHA_A);
    const b = w.picture('ann', SHA_B);
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_1', provider: 'nextcloud', locationId: 'loc_fin', sha: SHA_A });
    await w.index.note('org_a', { userId: 'ann', connectionId: 'dc_2', provider: 'nextcloud', locationId: null, sha: SHA_B });
    assert.equal(await w.index.purgeLocations('org_a', 'nextcloud', ['loc_fin']), 1);
    assert.ok(!w.files.has(a));
    assert.ok(w.files.has(b));
});
