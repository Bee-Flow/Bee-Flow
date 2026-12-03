// @typecheck
/**
 * Opening a file of a connected folder (driveOpen.mts): only inside the folder, only viewer formats with the table's
 * content type, bytes that fit their extension, the size cap while streaming, encrypted folders closed, and every
 * fetch made with the viewer's own credential.
 *
 * Run: cd server && node --test core/documents/drives/driveOpen.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-open-test-secret-0123456789abcdef';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, collect } = require('../../../testUtils/driveFakes');
const c = require('./driveConnect.mts');
const o = require('./driveOpen.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');
const { _resetInsideMemoForTests } = require('./driveAccess.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
const BEN = { userId: 'ben', orgId: 'org_a' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5000, 0x20)]);

let w;
beforeEach(() => {
    w = driveWorld();
    _resetThrottleForTests();
    _resetInsideMemoForTests();
    delete process.env.DRIVE_OPEN_MAX_MB;
    w.nc.tree('ann', {
        '/Clients': { folder: true },
        '/Clients/Report.pdf': { bytes: PDF },
        '/Clients/fake.pdf': { bytes: Buffer.from('<html><script>x</script>') },
        '/Clients/page.html': { bytes: Buffer.from('<html>') },
        '/Clients/Locked': { folder: true, encrypted: true },
        '/Clients/Locked/inside.txt': { bytes: Buffer.from('cipher') },
        '/Clients/Sub': { folder: true },
        '/Outside.txt': { bytes: Buffer.from('nope') },
    });
    w.od.item('ann', { id: 'plans', name: 'Plans', folder: true, parentId: 'root-ann' });
    w.od.item('ann', { id: 'brief', name: 'Brief.docx', parentId: 'plans', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 9, 9]) });
    w.od.item('ann', { id: 'elsewhere', name: 'elsewhere.pdf', parentId: 'root-ann', bytes: Buffer.from('%PDF-') });
});

async function ncConn() {
    w.allow('nextcloud', { allowOwnFolders: true });
    return (await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients' })).connection;
}

test('Nextcloud: a PDF streams to its owner with the table\'s content type, fetched with their credential', async () => {
    const conn = await ncConn();
    const file = await o.openFile(w.deps, ANN, conn.id, { item: '/Report.pdf' });
    assert.equal(file.name, 'Report.pdf');
    assert.equal(file.contentType, 'application/pdf');
    assert.deepEqual(await collect(file.chunks), PDF);
    const get = w.calls.find((x) => x.verb === 'get');
    assert.equal(get.as, 'ann');
    assert.ok(get.url.endsWith('/Clients/Report.pdf'));
});

test('Nextcloud: not a viewer format, content that does not fit, the folder itself, and traversal are refused', async () => {
    const conn = await ncConn();
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/page.html' }), (e) => e.status === 415 && e.code === 'drive_format_unsupported');
    const fake = await o.openFile(w.deps, ANN, conn.id, { item: '/fake.pdf' });
    await assert.rejects(() => collect(fake.chunks), (e) => e.status === 415 && e.code === 'drive_content_mismatch');
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/' }), (e) => e.status === 400);
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/Sub' }), (e) => e.status === 415);
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/../Outside.txt' }), (e) => e.status === 400);
    assert.ok(!w.calls.some((x) => x.verb === 'get' && x.url.includes('Outside')));
});

test('Nextcloud: a file in an end-to-end encrypted folder is never fetched', async () => {
    const conn = await ncConn();
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/Locked/inside.txt' }), (e) => e.status === 409 && e.code === 'drive_folder_encrypted');
    assert.ok(!w.calls.some((x) => x.verb === 'get'));
});

test('the size cap: refused up front on the reported size, and while streaming when the drive sends more', async () => {
    process.env.DRIVE_OPEN_MAX_MB = '1';
    w.nc.tree('ann', { '/Clients/big.pdf': { size: 10, body: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 * 1024)]) } });
    w.nc.tree('ann', { '/Clients/huge.pdf': { bytes: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 * 1024)]) } });
    const conn = await ncConn();
    await assert.rejects(() => o.openFile(w.deps, ANN, conn.id, { item: '/huge.pdf' }), (e) => e.status === 413);
    const lying = await o.openFile(w.deps, ANN, conn.id, { item: '/big.pdf' });
    await assert.rejects(() => collect(lying.chunks), (e) => e.status === 413);
});

test('another person cannot open a file of someone else\'s connection', async () => {
    const conn = await ncConn();
    await assert.rejects(() => o.openFile(w.deps, BEN, conn.id, { item: '/Report.pdf' }), (e) => e.status === 404);
});

test('OneDrive: a file inside the connected folder opens; one outside it is a 404 and never downloaded', async () => {
    w.allow('onedrive', { allowOwnFolders: true });
    const { connection } = await c.connect(w.deps, ANN, { provider: 'onedrive', itemId: 'plans' });
    const file = await o.openFile(w.deps, ANN, connection.id, { item: 'brief' });
    assert.equal(file.contentType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal((await collect(file.chunks)).length, 6);
    await assert.rejects(() => o.openFile(w.deps, ANN, connection.id, { item: 'elsewhere' }), (e) => e.status === 404);
    await assert.rejects(() => o.openFile(w.deps, ANN, connection.id, { item: 'plans' }), (e) => e.status === 400 && e.code === 'drive_not_a_file');
    await assert.rejects(() => o.openFile(w.deps, ANN, connection.id, {}), (e) => e.status === 400);
    assert.deepEqual(w.calls.filter((x) => x.verb === 'download').map((x) => [x.as, x.id]), [['ann', 'brief']]);
});
