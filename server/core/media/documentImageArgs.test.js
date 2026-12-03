'use strict';

/**
 * The document tools receive a picture they can keep: an own storage URL in
 * document_write or document_edit becomes the picture's original bytes (the
 * document store fits it and keeps it apart), an `asset:` reference stays for
 * the store, a template value is embedded; one the caller may not use stops the
 * call with the reason.
 *
 * Run: cd server && node --test core/media/documentImageArgs.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const refs = require('./imageAssetRefs.mts');
const { embedDocumentToolImages } = require('./documentImageArgs.mts');

const realSeams = { ...refs.seams };
test.afterEach(() => { Object.assign(refs.seams, realSeams); });

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
function stub() {
    refs.seams.assets = () => ({ get: async () => null });
    refs.seams.readAsDataUrl = async () => PNG;
    refs.seams.shrink = async (d) => d;
}

test('document_write: the image the AI generated earlier lands in the document as an embedded picture', async () => {
    stub();
    const out = await embedDocumentToolImages('document_write', { documentId: 'd1', bodyHtml: '<h1>Bee</h1><img src="/api/storage/file/users/u1/images/img_1.png">' }, 'u1');
    assert.equal(out.args.bodyHtml, `<h1>Bee</h1><img src="${PNG}">`);
});

test('document_edit: the replacement text is embedded too', async () => {
    stub();
    const out = await embedDocumentToolImages('document_edit', { find_text: 'x', replace_text: '<img src="/api/storage/file/users/u1/uploads/logo.png">' }, 'u1');
    assert.equal(out.args.replace_text, `<img src="${PNG}">`);
});

test('an asset reference stays as written, and a storage URL keeps its original bytes (no shrinking here)', async () => {
    stub();
    let shrunk = 0;
    refs.seams.shrink = async (d) => { shrunk += 1; return d; };
    const html = '<img src="asset:img_0123456789abcdef01234567"><img src="/api/storage/file/users/u1/images/img_1.png">';
    const out = await embedDocumentToolImages('document_write', { documentId: 'd1', bodyHtml: html }, 'u1');
    assert.equal(out.args.bodyHtml, `<img src="asset:img_0123456789abcdef01234567"><img src="${PNG}">`);
    assert.equal(shrunk, 0);
});

test("another user's image stops the write with a reason", async () => {
    stub();
    const out = await embedDocumentToolImages('document_write', { bodyHtml: '<img src="/api/storage/file/users/u2/images/img_1.png">' }, 'u1');
    assert.match(out.error, /Nothing was written/);
});

test('template values: an image field gets the embedded picture', async () => {
    stub();
    const out = await embedDocumentToolImages('template_fill_set_values', { values: { photo: '/api/storage/file/users/u1/images/img_1.png', client: 'Acme' } }, 'u1');
    assert.deepEqual(out.args.values, { photo: PNG, client: 'Acme' });
});

test('other tools and bodies without references pass unchanged', async () => {
    stub();
    const args = { documentId: 'd1', bodyHtml: '<p>no pictures</p>' };
    assert.equal((await embedDocumentToolImages('document_write', args, 'u1')).args, args);
    const read = { documentId: 'd1' };
    assert.equal((await embedDocumentToolImages('document_read', read, 'u1')).args, read);
});
