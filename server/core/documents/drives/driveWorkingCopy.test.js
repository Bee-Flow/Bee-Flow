/**
 * Bee Flow's working copy of a file of a connected folder (driveWorkingCopy.mts): made on "Edit" only, out of the
 * Documents list, brought up to date when the file changed at the drive, and written back to the drive only while the
 * folder may be written, never over a file that changed there since. Every drive call runs as the copy's owner.
 *
 * Run: cd server && node --test core/documents/drives/driveWorkingCopy.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'drive-copy-test-secret-0123456789abcdef';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { driveWorld, fakeLibrary } = require('./driveFakes.testkit');
const c = require('./driveConnect.mts');
const wc = require('./driveWorkingCopy.mts');
const { _resetThrottleForTests } = require('./driveThrottle.mts');
const { _resetInsideMemoForTests } = require('./driveAccess.mts');

const ANN = { userId: 'ann', orgId: 'org_a' };
const BEN = { userId: 'ben', orgId: 'org_a' };
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x20)]);
const EDITED = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x41)]);
const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

let w;
let lib;
let deps;
beforeEach(() => {
    w = driveWorld();
    lib = fakeLibrary();
    deps = { drive: w.deps, files: () => lib, homeOrgOf: async (userId) => (userId === 'ann' || userId === 'ben' ? 'org_a' : null), maxVersions: () => 50 };
    _resetThrottleForTests();
    _resetInsideMemoForTests();
    w.nc.tree('ann', { '/Clients': { folder: true }, '/Clients/Offer.pdf': { bytes: PDF }, '/Clients/notes.txt': { bytes: Buffer.from('hello') } });
    w.od.item('ann', { id: 'plans', name: 'Plans', folder: true, parentId: 'root-ann' });
    w.od.item('ann', { id: 'brief', name: 'Brief.docx', parentId: 'plans', bytes: DOCX });
});

async function ncConn(access = 'read', ceiling = access) {
    w.allow('nextcloud', { allowOwnFolders: true, ownAccess: ceiling });
    return (await c.connect(w.deps, ANN, { provider: 'nextcloud', path: '/Clients', access })).connection;
}

/** Bee changes the copy: its next version in the library. */
async function edit(documentId, bytes = EDITED) {
    await lib.addVersion(documentId, 'ann', { bytes, format: 'pdf', meta: { by: 'edit' }, maxVersions: 50 });
}

const uploads = () => w.calls.filter((x) => x.verb === 'upload');
const ncFile = () => w.deps.resolveApi({ provider: 'nextcloud_files', file: { path: '/' }, linkedByUserId: 'ann' }, { orgId: 'org_a', accept: 'all' })
    .then(({ cred }) => cred.fetch('https://nc.example.test/remote.php/dav/files/ann/Clients/Offer.pdf')).then((r) => r.arrayBuffer()).then((b) => Buffer.from(b));

test('nothing is copied until Edit asks for it; then the drive\'s file is version 1, out of the Documents list', async () => {
    const conn = await ncConn();
    assert.equal(await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf' }), null);
    assert.equal(lib.docs.size, 0);
    const made = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    assert.deepEqual({ version: made.version, access: made.access, inSync: made.inSync }, { version: 1, access: 'read', inSync: true });
    const doc = lib.docs.get(made.documentId);
    assert.ok(doc.versions[0].bytes.equals(PDF));
    assert.equal(doc.hidden, true);
    assert.deepEqual(doc.origin, { kind: 'drive', connectionId: conn.id, item: '/Offer.pdf' });
    assert.equal((await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true })).documentId, made.documentId, 'the same file again is the same copy');
    assert.ok(w.audits.filter((a) => a.action === 'drive.file.copy').every((a) => !JSON.stringify(a).includes('Offer')), 'no file name in the audit');
});

test('in a folder that may only be read, a change stays a version in Bee Flow and the drive is never written', async () => {
    const conn = await ncConn('read');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'kept');
    assert.equal(uploads().length, 0);
    assert.ok((await ncFile()).equals(PDF));
    assert.equal((await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf' })).inSync, false);
});

test('in a folder that may be written, a change goes back to the drive as its owner, guarded by the marker it was read at', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'saved');
    assert.deepEqual(uploads().map((u) => [u.as, u.path, u.ifMatch]), [['ann', '/Clients/Offer.pdf', '"/Clients/Offer.pdf"']]);
    assert.ok((await ncFile()).equals(EDITED));
    const again = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf' });
    assert.deepEqual({ version: again.version, inSync: again.inSync }, { version: 2, inSync: true }, 'its own write does not come back as another version');
});

test('a file changed at the drive since is never overwritten; opening it again brings the drive\'s version in on top', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    const theirs = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x42)]);
    w.nc.tree('ann', { '/Clients/Offer.pdf': { bytes: theirs, etag: '"changed-in-nextcloud"', fileId: '102' } });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'conflict');
    assert.ok((await ncFile()).equals(theirs));
    const again = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf' });
    assert.deepEqual({ version: again.version, inSync: again.inSync }, { version: 3, inSync: true });
    assert.ok(lib.docs.get(documentId).versions[1].bytes.equals(EDITED), 'Bee\'s change stays as a version');
});

test('a second change in the same turn, stored again under the same version number, goes back to the drive too', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'saved');
    const second = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x43)]);
    const out = await lib.addVersion(documentId, 'ann', { bytes: second, format: 'pdf', meta: { by: 'edit' }, maxVersions: 50, replace: { version: 2, conversationId: 'c1' } });
    assert.equal(out.status, 'replaced');
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps, { replaced: true }), 'saved');
    assert.equal(uploads().length, 2);
    assert.ok((await ncFile()).equals(second));
    const again = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf' });
    assert.deepEqual({ version: again.version, inSync: again.inSync }, { version: 2, inSync: true });
});

test('a replaced version that meets a file changed at the drive is a conflict, and the copy is not in sync', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'saved');
    const theirs = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x42)]);
    w.nc.tree('ann', { '/Clients/Offer.pdf': { bytes: theirs, etag: '"changed-in-nextcloud"', fileId: '102' } });
    await lib.addVersion(documentId, 'ann', { bytes: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x43)]), format: 'pdf', meta: { by: 'edit' }, maxVersions: 50, replace: { version: 2, conversationId: 'c1' } });
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps, { replaced: true }), 'conflict');
    assert.ok((await ncFile()).equals(theirs));
    assert.notEqual(lib.copies.get(documentId).syncedVersion, 2, 'the replaced version is not recorded as the drive\'s');
});

test('the administrator lowering the folder to read stops the next write at once', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    w.policy.providers.nextcloud.ownAccess = 'read';
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'kept');
    assert.equal(uploads().length, 0);
});

test('OneDrive: written back by item id with the eTag as If-Match', async () => {
    w.allow('onedrive', { allowOwnFolders: true, ownAccess: 'read_write' });
    const conn = (await c.connect(w.deps, ANN, { provider: 'onedrive', driveId: 'd-ann', itemId: 'plans', access: 'read_write' })).connection;
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: 'brief', create: true });
    await lib.addVersion(documentId, 'ann', { bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 7]), format: 'docx', meta: { by: 'edit' }, maxVersions: 50 });
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'saved');
    assert.deepEqual(uploads().map((u) => [u.as, u.id, u.ifMatch]), [['ann', 'brief', 'e-brief']]);
});

test('OneDrive: a rename or move at the drive (a new eTag, the same bytes) keeps Bee\'s newer version on top', async () => {
    w.allow('onedrive', { allowOwnFolders: true, ownAccess: 'read' });
    const conn = (await c.connect(w.deps, ANN, { provider: 'onedrive', driveId: 'd-ann', itemId: 'plans', access: 'read' })).connection;
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: 'brief', create: true });
    const bees = Buffer.from([0x50, 0x4b, 0x03, 0x04, 7]);
    await lib.addVersion(documentId, 'ann', { bytes: bees, format: 'docx', meta: { by: 'edit' }, maxVersions: 50 });
    assert.equal(await wc.pushWorkingCopy(documentId, 'ann', deps), 'kept');
    w.od.item('ann', { id: 'brief', name: 'Brief final.docx', parentId: 'plans', bytes: DOCX, eTag: 'e-renamed' });
    const again = await wc.workingCopy(deps, ANN, conn.id, { item: 'brief' });
    assert.deepEqual({ version: again.version, inSync: again.inSync }, { version: 2, inSync: false });
    assert.ok(lib.docs.get(documentId).versions.at(-1).bytes.equals(bees), 'Bee\'s change stays the newest version');
    assert.equal(lib.copies.get(documentId).syncedMarker, 'e-renamed', 'the new eTag guards the next write');
    w.od.item('ann', { id: 'brief', name: 'Brief final.docx', parentId: 'plans', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 9]), eTag: 'e-changed' });
    assert.equal((await wc.workingCopy(deps, ANN, conn.id, { item: 'brief' })).version, 3, 'changed bytes at the drive still come in');
});

test('only its owner reaches a copy: another person\'s push does nothing, their Edit on the folder is a 404', async () => {
    const conn = await ncConn('read_write');
    const { documentId } = await wc.workingCopy(deps, ANN, conn.id, { item: '/Offer.pdf', create: true });
    await edit(documentId);
    assert.equal(await wc.pushWorkingCopy(documentId, 'ben', deps), 'none');
    await assert.rejects(wc.workingCopy(deps, BEN, conn.id, { item: '/Offer.pdf', create: true }), (e) => e.status === 404);
    assert.equal(uploads().length, 0);
});

test('a file Bee Flow keeps no versions of is refused, and nothing is stored', async () => {
    const conn = await ncConn();
    await assert.rejects(wc.workingCopy(deps, ANN, conn.id, { item: '/notes.txt', create: true }), (e) => e.status === 415 && e.code === 'drive_copy_unsupported');
    assert.equal(lib.docs.size, 0);
});
