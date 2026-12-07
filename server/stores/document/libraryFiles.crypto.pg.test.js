'use strict';

/**
 * A library file is kept at rest the way its document's body is: in clear without an encryption policy, sealed under
 * the owner's key while private and under the organisation's key once shared or filed into a project; its bytes under
 * the file's own data key, its title, origin and version facts as sealed fields, and no plain hash of encrypted bytes.
 * Against a real Postgres (PGlite behind db.js) and an object store in memory (testUtils/libraryFile.testkit.js).
 *
 * Run: cd server && node --test stores/document/libraryFiles.crypto.pg.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { useLibraryFileKit } = require('../../testUtils/libraryFile.testkit');

const kit = useLibraryFileKit();
const TITLE = 'Jaarrekening 2025 klant.docx';
const V1 = Buffer.from('PK word bytes v1');
const V2 = Buffer.from('PK word bytes v2, changed');

const contextOf = (value) => (typeof value === 'string' ? JSON.parse(value) : value).documentContext;
const objectOf = (key) => kit.storage.objects.get(key);

test('without an encryption policy the file is kept in clear: its name, its bytes and a plain hash', async () => {
    const doc = await kit.addFile();
    const { document, file, versions } = await kit.rows(doc.id);
    assert.equal(document.doc_type, 'file');
    assert.equal(document.name, TITLE, 'the name column holds the title of a file in clear');
    assert.equal(file.title, TITLE);
    assert.equal(file.file_key, null);
    assert.deepEqual(objectOf(versions[0].storage_key), V1, 'the bytes as they came');
    assert.equal(versions[0].content_key, kit.sha(V1));
    assert.ok(!versions[0].storage_key.includes('Jaarrekening'), 'the storage key names no file');
    const read = await kit.files.readVersion(doc.id, 'ann');
    assert.equal(kit.sha(read.bytes), kit.sha(V1));
});

test('managed encryption: nothing readable at rest, and the reader gets the same bytes back', async () => {
    kit.setTier('managed');
    const doc = await kit.addFile();
    assert.equal(doc.name, TITLE, 'the reader sees the title');
    const { document, file, versions } = await kit.rows(doc.id);
    assert.equal(document.name, '', 'no title in the plain name column');
    assert.ok(!JSON.stringify(document).includes('Jaarrekening'));
    assert.ok(!JSON.stringify(file).includes('Jaarrekening'), 'title and origin sealed');
    assert.ok(!JSON.stringify(versions).includes('upload'), 'the version facts sealed');
    assert.deepEqual({ scope: contextOf(file.title).scope, tier: contextOf(file.title).tier }, { scope: 'user', tier: 'managed' });
    assert.ok(String(file.file_key).startsWith('{'), 'the data key is sealed');
    const stored = objectOf(versions[0].storage_key);
    assert.ok(!stored.includes(V1), 'the stored bytes are not the file');
    assert.equal(stored.subarray(0, 5).toString(), 'BFLF1');
    assert.notEqual(versions[0].content_key, kit.sha(V1), 'no plain hash of encrypted bytes');
    const read = await kit.files.readVersion(doc.id, 'ann');
    assert.equal(kit.sha(read.bytes), kit.sha(V1), 'sha before = sha after');
});

test('zero-knowledge: sealed under the person\'s own key, unreadable without it, listed as locked', async () => {
    kit.setTier('zk');
    const doc = await kit.asPerson('ann', () => kit.addFile());
    const { file } = await kit.rows(doc.id);
    assert.equal(contextOf(file.title).tier, 'zk');
    await assert.rejects(kit.files.getFile(doc.id, 'ann'), (e) => e.status === 423, 'no key loaded: the file does not open');
    const page = await kit.store.listDocumentsPage('ann', { includeFiles: true });
    const row = page.documents.find((d) => d.id === doc.id);
    assert.equal(row.name, '');
    assert.equal(row.file.locked, true, 'the list still answers');
    const opened = await kit.asPerson('ann', () => kit.files.readVersion(doc.id, 'ann'));
    assert.equal(kit.sha(opened.bytes), kit.sha(V1));
});

test('encryption switched on later: the next write seals what was kept in clear', async () => {
    const doc = await kit.addFile();
    const before = await kit.rows(doc.id);
    kit.setTier('managed');
    const out = await kit.files.addVersion(doc.id, 'ann', { bytes: V2, format: 'docx', meta: { by: 'edit', conversationId: 'c1' }, maxVersions: 20 });
    assert.equal(out.status, 'written');
    assert.equal(out.version, 2);
    const after = await kit.rows(doc.id);
    assert.equal(after.document.name, '');
    assert.ok(String(after.file.title).startsWith('{'));
    assert.notEqual(after.versions[0].storage_key, before.versions[0].storage_key, 'version 1 was written again, encrypted');
    assert.equal(objectOf(before.versions[0].storage_key), undefined, 'and its clear copy removed');
    assert.notEqual(after.versions[0].content_key, kit.sha(V1));
    const v1 = await kit.files.readVersion(doc.id, 'ann', 1);
    assert.equal(kit.sha(v1.bytes), kit.sha(V1));
});

test('a sharing change and filing into a project seal the file under the organisation key; the bytes stay', async () => {
    kit.setTier('managed');
    const shared = await kit.addFile();
    const before = await kit.rows(shared.id);
    await require('../lib/documentSharing').setSharing('document', shared.id, 'ann', { audience: 'organisation', access: 'view' });
    const after = await kit.rows(shared.id);
    assert.equal(contextOf(after.file.file_key).scope, 'organisation');
    assert.equal(contextOf(after.versions[0].meta).scope, 'organisation', 'the version facts too');
    assert.equal(after.versions[0].storage_key, before.versions[0].storage_key, 'the bytes are not rewritten');
    const read = await kit.files.readVersion(shared.id, 'ben');
    assert.equal(kit.sha(read.bytes), kit.sha(V1), 'a colleague reads it');

    const filed = await kit.addFile();
    assert.equal(await kit.store.setDocumentProject(filed.id, 'ann', 'p1'), true);
    assert.equal(contextOf((await kit.rows(filed.id)).file.title).scope, 'organisation');
    const member = await kit.files.readVersion(filed.id, 'cas');
    assert.equal(kit.sha(member.bytes), kit.sha(V1), 'a project member reads it');
});

test('the rows go with their document: deleted for good, the owner erased, the organisation erased', async () => {
    const gone = await kit.addFile();
    await kit.store.deleteDocument(gone.id, { userId: 'ann' });
    assert.equal(await kit.store.removeArchivedDocument(gone.id, 'ann'), true);
    const left = await kit.rows(gone.id);
    assert.equal(left.file, undefined);
    assert.deepEqual(left.versions, []);

    const owners = await kit.addFile();
    await kit.pg.query('DELETE FROM studio_documents WHERE user_id = $1 AND id = $2', ['ann', owners.id]);
    assert.equal((await kit.rows(owners.id)).versions.length, 0, 'the account erasure step (studio_documents: deleted by user_id)');

    const orgs = await kit.addFile();
    const key = (await kit.rows(orgs.id)).versions[0].storage_key;
    await require('./libraryFileObjects.mts').eraseOrganisationFiles('org1');
    assert.equal(objectOf(key), undefined, 'the organisation erasure removes the bytes before the rows');
    await kit.pg.query('DELETE FROM studio_documents WHERE organization_id = $1 AND id = $2', ['org1', orgs.id]);
    assert.equal((await kit.rows(orgs.id)).versions.length, 0);
});

test('a file kept out of the Documents list (a connected folder\'s working copy) is never the chat file\'s twin', async () => {
    const pdf = Buffer.from('%PDF the working copy bytes');
    const copy = await kit.addFile({ title: 'Offer.pdf', versions: [kit.version(pdf, 'pdf', { by: 'import' })], origin: { kind: 'drive', connectionId: 'dc_1', item: '/Offer.pdf' }, originRef: { conversationId: 'drive:dc_1', line: '101' } });
    await kit.files.markCopy(copy.id, 'ann', 'drive:dc_1', { hidden: true });
    assert.equal(await kit.files.sameFileOf('ann', pdf, 'pdf'), null, 'the hidden copy is not listed, so it cannot stand for the upload');
    const listed = await kit.addFile({ title: 'Offer.pdf', versions: [kit.version(pdf, 'pdf')] });
    assert.equal(await kit.files.sameFileOf('ann', pdf, 'pdf'), listed.id);
});

test('a chat file with the same bytes as one of the person\'s own library files names that file, sealed or in clear; another person\'s never', async () => {
    for (const tier of ['none', 'managed']) {
        kit.setTier(tier);
        const logo = Buffer.from(`PNG the ${tier} logo`);
        const other = Buffer.from(`PNG the ${tier} lago`);
        const file = await kit.addFile({ title: 'logo.png', versions: [kit.version(Buffer.from(`PNG an older ${tier} logo`), 'png'), kit.version(logo, 'png')] });
        assert.equal(await kit.files.sameFileOf('ann', logo, 'png'), file.id, `${tier}: the file whose version has these bytes`);
        assert.equal(await kit.files.sameFileOf('ann', Buffer.from(`PNG an older ${tier} logo`), 'png'), file.id, `${tier}: an older version counts too`);
        assert.equal(await kit.files.sameFileOf('ann', other, 'png'), null, `${tier}: same size, other bytes`);
        assert.equal(await kit.files.sameFileOf('ann', logo, 'jpeg'), null, `${tier}: another format`);
        assert.equal(await kit.files.sameFileOf('ben', logo, 'png'), null, `${tier}: only the person's own files`);
    }
});
