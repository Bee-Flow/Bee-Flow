/**
 * core/documents/preview/previewSource.mts — the renderer seam: the default renderer is the document
 * converter (core/documents/officeRender/service.mts). Without OFFICE_RENDER_URL it answers
 * `unavailable` for every Office format the panel previews, the macro-enabled ones included (the
 * converter takes them under their plain names); a PDF is itself and never reaches it.
 *
 * Run: cd server && node --test core/documents/preview/previewSource.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.OFFICE_RENDER_URL;
const { defaultOfficeRenderer, pdfPreviewOf, retryAfterMs } = require('./previewSource.mts');

test('the default renderer is the converter: unavailable without OFFICE_RENDER_URL, for every Office format the panel shows', async () => {
    const renderer = defaultOfficeRenderer();
    for (const format of ['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm']) {
        const made = await pdfPreviewOf({ bytes: Buffer.from('PK'), format, ownerPrefix: 'users/u1/' }, renderer);
        assert.deepEqual(made, { status: 'unavailable' }, format);
    }
    const pdf = Buffer.from('%PDF-1.7');
    assert.deepEqual(await pdfPreviewOf({ bytes: pdf, format: 'pdf', ownerPrefix: 'users/u1/' }, renderer), { status: 'ready', pdf });
});

test('the wait before asking again: the renderer\'s estimate when it has one, else by queue position', () => {
    assert.equal(retryAfterMs(2), 3500);
    assert.equal(retryAfterMs(undefined, 1200), 1200);
    assert.equal(retryAfterMs(3, 0), 4500);
    assert.equal(retryAfterMs(undefined, 600_000), 60_000);
});
