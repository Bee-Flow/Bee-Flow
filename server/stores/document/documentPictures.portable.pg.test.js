'use strict';

/**
 * A designed document's pictures travel with it when it leaves its document, against a real Postgres (PGlite):
 *
 *   - a package captures a template with its pictures inside (projects/packaging/capture.js inlines them); installed
 *     in another organisation it keeps the same pictures, byte for byte, without a second encoding;
 *   - a release revision written into a stage template (solutionTemplates.createVersionRow) keeps its pictures with
 *     the document, and that pinned revision renders with them;
 *   - a stage template reads back with its pictures inside (projects/stages/stagePayload.js), so it hashes like the
 *     release it was installed from.
 *
 * Run: cd server && node --test stores/document/documentPictures.portable.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { photoPng, logoPng, dataUrl } = require('../../testUtils/pictureFixtures');

const { pg, close } = usePglitePool();
const store = require('../documentStore');
const solutionTemplates = require('./solutionTemplates');
const { withDocumentPictures } = require('../../core/documents/pictures/inlinePictures.mts');
const { readStageShape, canonicalOf, hashPayload } = require('../../projects/stages/stagePayload');

let photo;
let logo;

before(async () => {
    await pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT); INSERT INTO users VALUES ('ann','org1'), ('olga','org2');`);
    await store.initDB();
    photo = await photoPng(1200, 800);
    logo = await logoPng(900, 300);
});
after(close);

const PLAIN = { houseStyle: false };
const BODY = () => `<img src="${dataUrl(logo)}" style="width:30mm"><p>Offerte</p><img src="${dataUrl(photo)}" style="width:80mm">`;
const pictureRows = async (documentId) => (await pg.query('SELECT ref_id, sha256 FROM studio_document_pictures WHERE document_id = $1 ORDER BY ref_id', [documentId])).rows;

test('a template captured with its pictures inside keeps them, byte for byte, when installed in another organisation', async () => {
    const source = await store.createDocument({ userId: 'ann', name: 'Offerte', docType: 'quote', kind: 'template', bodyHtml: BODY(), settings: PLAIN });
    const captured = await withDocumentPictures(await store.getDocument(source.id, 'ann'));
    assert.equal(captured.bodyHtml.includes('asset:img_'), false, 'the package carries the pictures, not references');
    const installed = await store.createDocument({ userId: 'olga', name: 'Offerte', docType: 'quote', kind: 'template', bodyHtml: captured.bodyHtml, settings: PLAIN });
    assert.equal(installed.bodyHtml, source.bodyHtml, 'the same references');
    assert.deepEqual(await pictureRows(installed.id), await pictureRows(source.id), 'the same pictures, not encoded a second time');
    assert.equal((await withDocumentPictures(installed)).bodyHtml, captured.bodyHtml);
});

test('a release revision written into a template keeps its pictures with the document, and renders with them', async () => {
    const doc = await store.createDocument({ userId: 'ann', name: 'Offerte', docType: 'quote', kind: 'template', bodyHtml: '<p>v1</p>', settings: PLAIN });
    const versionId = await solutionTemplates.createVersionRow(doc.id, { bodyHtml: BODY(), css: '', summary: 'Release 2' }, { actorId: 'ann' });
    const pinned = await store.getDocumentVersion(doc.id, 'ann', versionId);
    assert.ok(Buffer.byteLength(pinned.bodyHtml) < 300, `the revision stores references: ${pinned.bodyHtml}`);
    assert.equal((await pictureRows(doc.id)).length, 2);
    assert.equal((await withDocumentPictures(pinned)).missingPictures, undefined, 'every picture of the pinned revision renders');
});

test('a stage template reads back with its pictures inside, so it hashes like the release it came from', async () => {
    const doc = await store.createDocument({ userId: 'ann', name: 'Offerte', docType: 'quote', kind: 'template', bodyHtml: BODY(), settings: PLAIN });
    const captured = await withDocumentPictures(await store.getDocument(doc.id, 'ann'));
    const shape = await readStageShape('document', doc.id);
    assert.equal(shape.body_html, captured.bodyHtml);
    assert.equal(hashPayload(canonicalOf('document', shape)), hashPayload(canonicalOf('document', captured)));
});
