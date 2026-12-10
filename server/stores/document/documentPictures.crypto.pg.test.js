'use strict';

/**
 * The pictures of a designed document are sealed exactly as its body is, in the same transaction, on every path that
 * seals the body again; and they go when their document goes, but stay as long as a kept revision places them.
 * Against a real Postgres (PGlite behind db.js), with the encryption policy and keys as fixtures
 * (stores/lib/documentCrypto.js keySources).
 *
 *   - encryption switched on: the next write seals the body, and the pictures stored in clear with it;
 *   - managed → zero-knowledge: the next write seals the pictures under the person's own key;
 *   - a sharing change (team library) and filing into a project: the organisation key, like the body;
 *   - deleting for good, erasing the owner or the organisation: the pictures go (ON DELETE CASCADE);
 *   - a picture only an old revision places stays until that revision is pruned.
 *
 * Run: cd server && node --test stores/document/documentPictures.crypto.pg.test.js
 */

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const sharp = require('sharp');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { makeSwaps } = require('../../testUtils/swaps');
const { logoPng, dataUrl } = require('../../testUtils/pictureFixtures');

const { pg, close } = usePglitePool();
const store = require('../documentStore');
const { readPictures, keyFunction } = require('./documentPictures.mts');
const contentCrypto = require('../lib/documentCrypto');
const { withDocumentPictures } = require('../../core/documents/pictures/inlinePictures.mts');
const projectRole = require('../lib/projectRole');

const { swap, restore } = makeSwaps();
const KEYS = { user: crypto.randomBytes(32), org: crypto.randomBytes(32), project: crypto.randomBytes(32), session: crypto.randomBytes(32) };
let tier = 'none';
let logo;

before(async () => {
    await pg.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT, organization_id TEXT NOT NULL DEFAULT '');
        INSERT INTO users VALUES ('ann','org1'), ('ben','org1');
        INSERT INTO projects VALUES ('p1','ann','org1');
    `);
    await store.initDB();
    logo = await logoPng(600, 200);
    swap(contentCrypto.keySources, 'policy', async () => ({ enabled: tier !== 'none', tier }));
    swap(contentCrypto.keySources, 'userKey', async () => KEYS.user);
    swap(contentCrypto.keySources, 'orgKey', async () => KEYS.org);
    swap(contentCrypto.keySources, 'projectKey', async () => KEYS.project);
    swap(projectRole.lookup, 'roleOf', async (userId, projectId) => (projectId === 'p1' && userId === 'ann' ? 'owner' : null));
});
afterEach(() => { tier = 'none'; });
after(async () => { restore(); await close(); });

/** As the person is signed in with their zero-knowledge key loaded. */
const asAnn = (fn) => contentCrypto.sessions.run({ session: { user: { id: 'ann' }, encryptionKey: KEYS.session.toString('base64') } }, fn);
const make = (extra = {}) => store.createDocument({ userId: 'ann', name: 'Offerte', docType: 'quote', bodyHtml: `<img src="${dataUrl(logo)}" style="width:40mm"><p>v1</p>`, settings: { houseStyle: false }, ...extra });
const stored = async (documentId) => (await pg.query('SELECT ref_id, content_key, data FROM studio_document_pictures WHERE document_id = $1', [documentId])).rows;
const isPicture = async (base64) => sharp(Buffer.from(base64, 'base64')).metadata().then(() => true, () => false);
const contextOf = (data) => JSON.parse(data).documentContext;

const plainHash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** The stored picture before a change: its reference, its duplicate key and the plain hash of its bytes. */
async function pictureOf(documentId) {
    const [row] = await stored(documentId);
    const bytes = (await readPictures(documentId, [row.ref_id])).get(row.ref_id).bytes;
    return { ref: row.ref_id, contentKey: row.content_key, hash: plainHash(bytes) };
}

/**
 * After the change: the same reference, no picture bytes any more, sealed with `expect`, opening to the same bytes,
 * and its duplicate key made again under the new key (never the plain hash).
 */
async function assertSealed(documentId, before, expect) {
    const [row] = await stored(documentId);
    assert.equal(row.ref_id, before.ref, 'the reference the body names stays');
    assert.ok(row.data.startsWith('{'), 'an envelope, not base64 picture bytes');
    assert.equal(await isPicture(row.data), false);
    assert.deepEqual({ scope: contextOf(row.data).scope, tier: contextOf(row.data).tier }, expect);
    const opened = (await readPictures(documentId, [row.ref_id])).get(row.ref_id);
    assert.equal(plainHash(opened.bytes), before.hash, 'opens to the same bytes');
    assert.notEqual(row.content_key, before.hash, 'the duplicate key is not the plain hash');
    assert.notEqual(row.content_key, before.contentKey, 'the duplicate key was made again');
    assert.equal(row.content_key, (await keyFunction(contextOf(row.data), documentId))(opened.bytes), 'under the new key, in the same step');
}

test('encryption switched on: the next write seals the pictures with the body, in clear before', async () => {
    const doc = await make();
    const [plain] = await stored(doc.id);
    assert.equal(await isPicture(plain.data), true, 'no encryption yet: the picture is stored as it is');
    const before = await pictureOf(doc.id);
    tier = 'managed';
    await store.updateDocument(doc.id, 'ann', { bodyHtml: doc.bodyHtml.replace('v1', 'v2'), expectedVersionId: doc.versionId });
    const { rows: [row] } = await pg.query('SELECT body_html FROM studio_documents WHERE id = $1', [doc.id]);
    assert.ok(row.body_html.startsWith('{'), 'the body is sealed');
    await assertSealed(doc.id, before, { scope: 'user', tier: 'managed' });
    const first = await store.getDocumentVersion(doc.id, 'ann', doc.versionId);
    const shown = await withDocumentPictures(first);
    assert.equal(shown.missingPictures, undefined, 'the first revision still shows its picture');
    assert.ok(shown.bodyHtml.includes('data:image/'));
});

test('managed to zero-knowledge: the next write seals the pictures under the person\'s own key', async () => {
    tier = 'managed';
    const doc = await make();
    assert.equal(contextOf((await stored(doc.id))[0].data).tier, 'managed');
    const before = await pictureOf(doc.id);
    tier = 'zk';
    await asAnn(async () => {
        await store.updateDocument(doc.id, 'ann', { bodyHtml: doc.bodyHtml.replace('v1', 'v2'), expectedVersionId: doc.versionId });
        await assertSealed(doc.id, before, { scope: 'user', tier: 'zk' });
    });
});

test('a sharing change seals the pictures with the organisation key, filing into a project with the project key, like the body', async () => {
    tier = 'managed';
    const shared = await make({ kind: 'template' });
    const one = await pictureOf(shared.id);
    await store.updateDocument(shared.id, 'ann', { visibility: 'team', expectedVersionId: shared.versionId });
    await assertSealed(shared.id, one, { scope: 'organisation', tier: 'managed' });

    const filed = await make();
    const two = await pictureOf(filed.id);
    assert.equal(await store.setDocumentProject(filed.id, 'ann', 'p1'), true);
    await assertSealed(filed.id, two, { scope: 'project', tier: 'managed' });
});

test('the pictures go with their document: deleted for good, the owner erased, the organisation erased', async () => {
    const gone = await make();
    assert.equal((await stored(gone.id)).length, 1);
    await store.deleteDocument(gone.id, { userId: 'ann' });
    assert.equal(await store.removeArchivedDocument(gone.id, 'ann'), true);
    assert.equal((await stored(gone.id)).length, 0);

    const owners = await make();
    await pg.query('DELETE FROM studio_documents WHERE user_id = $1 AND id = $2', ['ann', owners.id]);
    assert.equal((await stored(owners.id)).length, 0, 'the account erasure step (studio_documents: deleted by user_id)');
    const orgs = await make();
    await pg.query('DELETE FROM studio_documents WHERE organization_id = $1 AND id = $2', ['org1', orgs.id]);
    assert.equal((await stored(orgs.id)).length, 0, 'the organisation erasure step');
});

test('a picture only an old revision places stays until that revision is pruned', async (t) => {
    const saved = process.env.DOCUMENT_MAX_PICTURES;
    process.env.DOCUMENT_MAX_PICTURES = '1';
    t.after(() => { if (saved === undefined) delete process.env.DOCUMENT_MAX_PICTURES; else process.env.DOCUMENT_MAX_PICTURES = saved; });
    let doc = await make({ bodyHtml: '<p>start</p>' });
    const write = async (colour) => {
        doc = await store.updateDocument(doc.id, 'ann', { bodyHtml: `<img src="${dataUrl(await logoPng(300, 100, colour))}">`, expectedVersionId: doc.versionId, source: 'ai', summary: colour });
        return { versionId: doc.versionId, ref: doc.bodyHtml.match(/asset:(img_[0-9a-f]+)/)[1] };
    };
    const a = await write('#aa0000');
    const b = await write('#00aa00');
    await write('#0000aa');
    assert.equal((await stored(doc.id)).length, 3, 'past the limit, but every picture is still placed by a kept revision');
    const pruned = await store.pruneVersions(doc.id, { selectPrunable: (rows) => rows.filter((r) => r.id === a.versionId).map((r) => r.id) });
    assert.equal(pruned, 1);
    const left = (await stored(doc.id)).map((r) => r.ref_id);
    assert.ok(!left.includes(a.ref), 'the picture of the pruned revision went with it');
    assert.ok(left.includes(b.ref), 'the picture of a kept revision stays');
});
