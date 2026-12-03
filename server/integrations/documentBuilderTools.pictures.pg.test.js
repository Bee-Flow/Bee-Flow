'use strict';

/**
 * A picture put into a designed document by the chat's document tools, against the real store on PGlite: the call
 * that once failed on the body limit (a figure with a picture added to a quote whose body already held two logos)
 * now stores, the body stays small, the answer says how to place the picture again, and an image of somebody else
 * is refused with nothing written.
 *
 * Run: cd server && node --test integrations/documentBuilderTools.pictures.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../testUtils/pglitePool');
const { photoPng, logoPng, dataUrl } = require('../testUtils/pictureFixtures');

const { pg, close } = usePglitePool();
const store = require('../stores/documentStore');
const pictures = require('../stores/document/documentPictures.mts');
const { executeDocumentTool } = require('./documentBuilderTools');

const realOwnImage = pictures.seams.ownImage;
const IMAGES = new Map();
let photo;

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT); INSERT INTO users VALUES ('ann','org1'), ('ben','org1');`);
    await store.initDB();
    photo = await photoPng(1600, 1100);
    pictures.seams.ownImage = async (id, userId) => IMAGES.get(`${userId}/${id}`) || null;
});

after(async () => {
    pictures.seams.ownImage = realOwnImage;
    await close();
});

const scope = (...ids) => ({ has: (id) => ids.includes(id), add() {} });

/** A quote as it was before pictures were kept apart: two logos inline in a body of almost 500 KB. */
async function legacyQuote() {
    const doc = await store.createDocument({ userId: 'ann', name: 'Offerte groepenkast', docType: 'quote', bodyHtml: '<p>tmp</p>', settings: { houseStyle: false } });
    const logos = `<header><img class="logo" src="${dataUrl(await photoPng(420, 300, { grain: 40 }))}" style="width:40mm"><img class="logo" src="${dataUrl(await logoPng(900, 300))}" style="width:30mm"></header>`;
    const body = `${logos}<h1>Offerte</h1><p>Vervangen van de groepenkast.</p><h2>Toelichting</h2>`;
    await pg.query('UPDATE studio_documents SET body_html = $2 WHERE id = $1', [doc.id, body]);
    return { ...doc, bodyHtml: body };
}

test('document_edit with a multi-megabyte picture in the body stores it: the body is small, the answer says how to place it again', async () => {
    const doc = await legacyQuote();
    assert.ok(doc.bodyHtml.length > 300 * 1024, `the body already holds ${doc.bodyHtml.length} characters of pictures`);
    const figure = `<h2>Toelichting</h2><figure><img alt="Voorbeeld van de nieuwe groepenkast" src="${dataUrl(photo)}" style="display:block;width:58mm;height:auto"></figure>`;
    const out = await executeDocumentTool('document_edit', {
        documentId: doc.id, slot: 'body', find_text: '<h2>Toelichting</h2>', replace_text: figure, expectedVersionId: doc.versionId,
    }, { userId: 'ann', documentScope: scope(doc.id) });
    assert.equal(out.error, undefined, out.error);
    const stored = await store.getDocument(doc.id, 'ann');
    assert.ok(Buffer.byteLength(stored.bodyHtml) < 1024, `stored body is ${Buffer.byteLength(stored.bodyHtml)} bytes`);
    assert.equal(stored.bodyHtml.match(/src="asset:img_[0-9a-f]{24}"/g).length, 3, 'the two logos and the new picture');
    assert.match(out.pictures, /^Kept 3 pictures with the document, apart from the markup: asset:img_/);
    assert.match(out.pictures, /685x471 px JPEG, \d+ KB, fitted for 58 mm at 300 dpi/);
});

test('a generated image by its reference lands the same way; another member\'s image stops the edit with nothing written', async () => {
    IMAGES.set('ann/img_bbbbbbbbbbbbbbbbbbbbbbbb', { bytes: photo, mime: 'image/png' });
    const doc = await store.createDocument({ userId: 'ann', name: 'Offerte', docType: 'quote', bodyHtml: '<p>Kast</p>', settings: { houseStyle: false } });
    const own = await executeDocumentTool('document_edit', {
        documentId: doc.id, slot: 'body', find_text: '<p>Kast</p>', replace_text: '<p>Kast</p><img src="asset:img_bbbbbbbbbbbbbbbbbbbbbbbb" style="width:58mm">', expectedVersionId: doc.versionId,
    }, { userId: 'ann', documentScope: scope(doc.id) });
    assert.equal(own.error, undefined, own.error);
    assert.match((await store.getDocument(doc.id, 'ann')).bodyHtml, /^<p>Kast<\/p><img src="asset:img_[0-9a-f]{24}" style="width:58mm">$/);
    assert.match(own.pictures, /place it again/);

    const bens = await store.createDocument({ userId: 'ben', name: 'Offerte', docType: 'quote', bodyHtml: '<p>Kast</p>', settings: { houseStyle: false } });
    const refused = await executeDocumentTool('document_write', {
        documentId: bens.id, bodyHtml: '<img src="asset:img_bbbbbbbbbbbbbbbbbbbbbbbb">', expectedVersionId: bens.versionId,
    }, { userId: 'ben', documentScope: scope(bens.id) });
    assert.match(refused.error, /^Nothing was written\. asset:img_bbbbbbbbbbbbbbbbbbbbbbbb: This image cannot be used here/);
    assert.equal((await store.getDocument(bens.id, 'ben')).bodyHtml, '<p>Kast</p>');
});
