'use strict';

/**
 * The pictures of a designed document live apart from its markup, against a real Postgres (PGlite behind db.js, no
 * module mocking): a multi-megabyte data: picture is taken out, fitted and kept, so the stored body stays small and
 * the size limit counts the markup only; the same picture is kept once; a render (and the export, which is the PDF
 * render) puts it back; a copy keeps its pictures for a reader of the source; an image of somebody else never
 * resolves; and the limits are settings.
 *
 * Run: cd server && node --test stores/document/documentPictures.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { photoPng, logoPng, dataUrl } = require('../../testUtils/pictureFixtures');

const { pg, close } = usePglitePool();
const store = require('../documentStore');
const pictures = require('./documentPictures.mts');
const { withDocumentPictures } = require('../../core/documents/pictures/inlinePictures.mts');

const realOwnImage = pictures.seams.ownImage;
/** Images by owner and id, as stores/imageAssets.mts would hand them out (only to their owner). */
const IMAGES = new Map();
let photo;
let logo;

before(async () => {
    await pg.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        INSERT INTO users VALUES ('ann','org1'), ('ben','org1'), ('olga','org2');
    `);
    await store.initDB();
    photo = await photoPng(1600, 1100);
    logo = await logoPng(1200, 400);
    pictures.seams.ownImage = async (id, userId) => IMAGES.get(`${userId}/${id}`) || null;
});

after(async () => {
    pictures.seams.ownImage = realOwnImage;
    await close();
});

const PLAIN = { houseStyle: false };
const make = (userId, extra = {}) => store.createDocument({ userId, name: 'Offerte', docType: 'quote', bodyHtml: '<h1>Offerte</h1>', css: '', settings: PLAIN, ...extra });
const rows = async (documentId) => (await pg.query('SELECT ref_id, mime_type, byte_size, width FROM studio_document_pictures WHERE document_id = $1 ORDER BY created_at', [documentId])).rows;
const withEnv = (t, values) => {
    const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
    Object.assign(process.env, values);
    t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
};

test('a body with a multi-megabyte data: picture is stored small: the picture is fitted for its 58 mm and kept apart', async () => {
    const doc = await make('ann');
    const figure = `<figure><img alt="Nieuwe groepenkast" src="${dataUrl(photo)}" style="display:block;width:58mm;height:auto"></figure>`;
    assert.ok(figure.length > 3 * 1024 * 1024, `the data: picture is ${figure.length} characters`);
    const saved = await store.updateDocument(doc.id, 'ann', { bodyHtml: `<h1>Offerte</h1>${figure}`, expectedVersionId: doc.versionId }, { strictPictures: true });
    assert.ok(Buffer.byteLength(saved.bodyHtml) < 300, `stored body: ${saved.bodyHtml}`);
    assert.match(saved.bodyHtml, /<img alt="Nieuwe groepenkast" src="asset:img_[0-9a-f]{24}" style="display:block;width:58mm;height:auto">/);
    const [kept] = await rows(doc.id);
    assert.equal(kept.mime_type, 'image/jpeg');
    assert.equal(kept.width, 685, '58 mm at 300 dpi');
    assert.ok(kept.byte_size < 200 * 1024, `${kept.byte_size} bytes`);
    assert.equal(saved.pictures.stored.length, 1);
    assert.equal(saved.pictures.stored[0].fitted, 'fitted for 58 mm at 300 dpi');
    assert.equal((await store.getDocument(doc.id, 'ann')).bodyHtml, saved.bodyHtml);
});

test('the same picture twice, and again in a later write, is kept once under one reference', async () => {
    const doc = await make('ann');
    const img = `<img src="${dataUrl(logo)}" style="width:40mm">`;
    const first = await store.updateDocument(doc.id, 'ann', { bodyHtml: `${img}<p>tekst</p>${img}`, expectedVersionId: doc.versionId });
    const refs = first.bodyHtml.match(/asset:img_[0-9a-f]+/g);
    assert.equal(refs.length, 2);
    assert.equal(refs[0], refs[1]);
    const second = await store.updateDocument(doc.id, 'ann', { bodyHtml: `${first.bodyHtml}<footer>${img}</footer>`, expectedVersionId: first.versionId });
    assert.deepEqual([...new Set(second.bodyHtml.match(/asset:img_[0-9a-f]+/g))], [refs[0]]);
    assert.equal((await rows(doc.id)).length, 1);
    assert.equal(second.pictures, undefined, 'nothing new was kept');
});

test('a render puts the pictures back, and saving what the render shows changes nothing', async () => {
    const doc = await make('ann', { bodyHtml: `<img src="${dataUrl(logo)}" style="width:30mm"><p>a</p>` });
    const shown = await withDocumentPictures(await store.getDocument(doc.id, 'ann'));
    assert.match(shown.bodyHtml, /^<img src="data:image\/(png|webp);base64,[A-Za-z0-9+/=]+" style="width:30mm"><p>a<\/p>$/);
    const again = await store.updateDocument(doc.id, 'ann', { bodyHtml: shown.bodyHtml, expectedVersionId: doc.versionId });
    assert.equal(again.versionId, doc.versionId, 'the same content is no new revision');
    assert.equal((await rows(doc.id)).length, 1);
});

test('an own image is kept under a new reference of the document; somebody else\'s image is refused', async () => {
    IMAGES.set('ann/img_aaaaaaaaaaaaaaaaaaaaaaaa', { bytes: photo, mime: 'image/png' });
    const doc = await make('ann');
    const saved = await store.updateDocument(doc.id, 'ann', { bodyHtml: '<img src="asset:img_aaaaaaaaaaaaaaaaaaaaaaaa" style="width:100mm">', expectedVersionId: doc.versionId }, { strictPictures: true });
    assert.match(saved.bodyHtml, /^<img src="asset:img_[0-9a-f]{24}" style="width:100mm">$/);
    assert.ok(!saved.bodyHtml.includes('img_aaaaaaaaaaaaaaaaaaaaaaaa'), 'the image\'s own id is not stored with the document');
    assert.equal((await rows(doc.id))[0].width, 1181, '100 mm at 300 dpi');

    const bens = await make('ben');
    await assert.rejects(
        store.updateDocument(bens.id, 'ben', { bodyHtml: '<img src="asset:img_aaaaaaaaaaaaaaaaaaaaaaaa">', expectedVersionId: bens.versionId }, { strictPictures: true }),
        (e) => e.errorClass === 'document_picture_unusable' && /Nothing was written/.test(e.message),
    );
    assert.equal((await rows(bens.id)).length, 0);
    // Without strict (a person's own save) the reference stays and renders nothing.
    const kept = await store.updateDocument(bens.id, 'ben', { bodyHtml: '<img src="asset:img_aaaaaaaaaaaaaaaaaaaaaaaa">', expectedVersionId: bens.versionId });
    assert.deepEqual(kept.pictures.unresolved, ['asset:img_aaaaaaaaaaaaaaaaaaaaaaaa']);
    const shown = await withDocumentPictures(kept);
    assert.equal(shown.bodyHtml, '<img src="">');
    assert.equal(shown.missingPictures, 1);
});

test('a copy keeps its pictures for a reader of the source; a stranger cannot pull them into a document of their own', async () => {
    const source = await make('ann', { bodyHtml: `<img src="${dataUrl(logo)}" style="width:20mm">` });
    const ref = source.bodyHtml.match(/asset:(img_[0-9a-f]+)/)[1];
    const copy = await make('ann', { bodyHtml: source.bodyHtml });
    const copyRef = copy.bodyHtml.match(/asset:(img_[0-9a-f]+)/)[1];
    assert.notEqual(copyRef, ref, 'the copy names the picture with a reference of its own');
    assert.deepEqual((await rows(copy.id)).map((r) => r.ref_id), [copyRef]);
    assert.equal((await withDocumentPictures(copy)).bodyHtml, (await withDocumentPictures(source)).bodyHtml, 'the same picture');
    const theirs = await make('olga');
    await assert.rejects(
        store.updateDocument(theirs.id, 'olga', { bodyHtml: source.bodyHtml, expectedVersionId: theirs.versionId }, { strictPictures: true }),
        (e) => e.errorClass === 'document_picture_unusable',
    );
    assert.equal((await withDocumentPictures({ ...theirs, bodyHtml: source.bodyHtml })).missingPictures, 1, 'a render reads only the document\'s own pictures');
});

test('the limits are settings: pictures per document, and the markup alone against the body limit', async (t) => {
    withEnv(t, { DOCUMENT_MAX_PICTURES: '1', DOCUMENT_MAX_BODY_KB: '1' });
    const doc = await make('ann');
    const two = `<img src="${dataUrl(logo)}"><img src="${dataUrl(await logoPng(300, 100, '#aa0000'))}">`;
    await assert.rejects(store.updateDocument(doc.id, 'ann', { bodyHtml: two, expectedVersionId: doc.versionId }),
        (e) => e.status === 413 && e.message === 'The document is too large to store. It places 2 different pictures; one document may place 1.');
    const ok = await store.updateDocument(doc.id, 'ann', { bodyHtml: `<img src="${dataUrl(logo)}">`, expectedVersionId: doc.versionId });
    assert.ok(ok.bodyHtml.length < 100, 'one picture of 40 KB fits a 1 KB body: it does not count');
    await assert.rejects(store.updateDocument(doc.id, 'ann', { bodyHtml: `<p>${'x'.repeat(2048)}</p>`, expectedVersionId: ok.versionId }),
        (e) => e.errorClass === 'document_too_large' && e.message.startsWith('The document is too large to store. Its markup is 2 KB; the limit is 1 KB.'));
});

test('a page keeps its pictures in its own markup', async () => {
    const page = await store.createDocument({ userId: 'ann', name: 'Notities', docType: 'page', bodyHtml: `<p>a</p><img src="${dataUrl(logo)}">`, settings: PLAIN });
    assert.match(page.bodyHtml, /data:image\/png;base64,/);
    assert.equal((await rows(page.id)).length, 0);
});

test('a picture the body no longer places stays while a kept revision places it, past the limit too', async (t) => {
    withEnv(t, { DOCUMENT_MAX_PICTURES: '1' });
    const doc = await make('ann', { bodyHtml: `<img src="${dataUrl(logo)}">` });
    const a = await store.updateDocument(doc.id, 'ann', { bodyHtml: `<img src="${dataUrl(await logoPng(300, 100, '#00aa00'))}">`, expectedVersionId: doc.versionId });
    assert.equal((await rows(doc.id)).length, 2, 'the first one stays: the first revision places it');
    await store.updateDocument(doc.id, 'ann', { bodyHtml: `<img src="${dataUrl(await logoPng(300, 100, '#0000aa'))}">`, expectedVersionId: a.versionId });
    assert.equal((await rows(doc.id)).length, 3, 'every one is placed by a kept revision');
});

test('the export of a document (its PDF render, the portability route) carries its pictures inside', async (t) => {
    const render = require('../../core/documents/renderFilledDocument');
    let html = '';
    render._setDepsForTests({ renderStyledHtmlToPdf: async (input) => { html = input.html; return { buffer: Buffer.from('%PDF-1.7'), pages: 1 }; } });
    t.after(() => render._setDepsForTests(null));
    const doc = await make('ann', { bodyHtml: `<p>Offerte</p><img src="${dataUrl(logo)}" style="width:30mm">` });
    const ref = doc.bodyHtml.match(/asset:(img_[0-9a-f]+)/)[1];
    const kept = (await pictures.readPictures(doc.id, [ref])).get(ref);
    await render.renderFilledDocument({ document: await store.getDocument(doc.id, 'ann') });
    assert.ok(html.includes(`data:${kept.mime};base64,${kept.bytes.toString('base64')}`), 'the picture is inside the exported HTML');
    assert.ok(!html.includes('asset:img_'), 'no reference is left for the renderer to resolve');
});

test('two documents holding the same picture share no stored value about it', async (t) => {
    const contentCrypto = require('../lib/documentCrypto');
    const realPolicy = contentCrypto.keySources.policy;
    const realUserKey = contentCrypto.keySources.userKey;
    contentCrypto.keySources.policy = async () => ({ enabled: true, tier: 'managed' });
    contentCrypto.keySources.userKey = async (userId) => require('node:crypto').createHash('sha256').update(`key-of-${userId}`).digest();
    t.after(() => { contentCrypto.keySources.policy = realPolicy; contentCrypto.keySources.userKey = realUserKey; });
    const body = `<img src="${dataUrl(logo)}" style="width:30mm">`;
    const one = await make('ann', { bodyHtml: body });
    const two = await make('ann', { bodyHtml: body });
    const stored = async (id) => (await pg.query('SELECT ref_id, content_key, data FROM studio_document_pictures WHERE document_id = $1', [id])).rows[0];
    const [a, b] = [await stored(one.id), await stored(two.id)];
    assert.notEqual(a.ref_id, b.ref_id);
    assert.notEqual(a.content_key, b.content_key);
    assert.notEqual(a.data, b.data);
    const plainHash = require('node:crypto').createHash('sha256').update((await pictures.readPictures(one.id, [a.ref_id])).get(a.ref_id).bytes).digest('hex');
    assert.ok(![a.ref_id, a.content_key, a.data].some((v) => v.includes(plainHash.slice(0, 24))), 'nothing stored is the picture\'s plain hash');
    // Within one document the same picture is still found: a second write keeps one row.
    await store.updateDocument(one.id, 'ann', { bodyHtml: `${body}<p>x</p>`, expectedVersionId: one.versionId });
    assert.equal((await rows(one.id)).length, 1);
});
