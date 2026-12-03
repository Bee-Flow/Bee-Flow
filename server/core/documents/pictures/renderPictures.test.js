/**
 * A designed document with a large generated picture, printed by a real Chromium (opt-in):
 *
 *   DOCUMENT_BROWSER=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
 *     node --test core/documents/pictures/renderPictures.test.js
 *
 * The picture arrives as a multi-megabyte data: PNG, is taken out of the markup and fitted for the 58 mm it is shown
 * at (./preparePictures.mts), goes back inside the HTML for the render (./inlinePictures.mts), and the PDF stays
 * small. A picture placed wider than the page is fitted to the text column, not cut off.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const executablePath = process.env.DOCUMENT_BROWSER;
const chromium = require('../../../testUtils/localChromium').useLocalChromium(executablePath);

const { composeDocument } = require('../../../services/documentCompose');
const { renderStyledHtmlToPdf } = require('../render/documentPdf');
const { probeLayout, layoutWarnings, rawLayoutOf } = require('../render/layoutLint.mts');
const { preparePictures } = require('./preparePictures.mts');
const { withDocumentPictures } = require('./inlinePictures.mts');
const { photoPng, dataUrl } = require('../../../testUtils/pictureFixtures');

test.after(chromium.close);

/** The body with its pictures taken out, and a reader over what was kept (no database). */
async function keptApart(bodyHtml) {
    const prepared = await preparePictures({ bodyHtml, strict: true }, { existing: async () => [], ownImage: async () => null, otherDocument: async () => null });
    const kept = new Map(prepared.add.map((p) => [p.refId, p]));
    const read = async (_id, refs) => new Map(refs.filter((r) => kept.has(r)).map((r) => [r, kept.get(r)]));
    return { prepared, read };
}

test('a 5 MB generated picture placed at 58 mm prints into a small PDF, sharp, and a too wide one is fitted', { skip: !executablePath }, async () => {
    const source = await photoPng(1800, 1200);
    const wide = await photoPng(1200, 800, { grain: 4 });
    const body = `<h1>Offerte</h1><p>Vervangen van de groepenkast.</p>
        <figure><img alt="Voorbeeld" src="${dataUrl(source)}" style="display:block;width:58mm;height:auto"><figcaption>Voorbeeld</figcaption></figure>
        <p>Overzicht:</p><img alt="Breed" src="${dataUrl(wide)}" style="width:300mm">`;
    const { prepared, read } = await keptApart(body);
    assert.equal(prepared.add.length, 2);
    const fitted = prepared.add[0];
    assert.equal(fitted.width, 685, '58 mm at 300 dpi');
    const doc = await withDocumentPictures({ id: 'doc-1', docType: 'quote', bodyHtml: prepared.bodyHtml, css: '' }, read);
    const out = await renderStyledHtmlToPdf({ html: composeDocument({ ...doc, name: 'Offerte', settings: {} }), allowFallback: false, inspectPage: probeLayout });
    const warnings = layoutWarnings(rawLayoutOf(out.inspected), { pages: 1, pageChars: [200] });
    const sizes = { source: source.length, fitted: fitted.bytes.length, pdf: out.buffer.length };
    console.log(`[sizes] source picture ${sizes.source} bytes (1800x1200 PNG), fitted ${sizes.fitted} bytes (${fitted.width}x${fitted.height} ${fitted.mime}); wide one ${wide.length} -> ${prepared.add[1].bytes.length} bytes (${prepared.add[1].width}x${prepared.add[1].height}); PDF ${sizes.pdf} bytes`);
    assert.ok(source.length > 4 * 1024 * 1024, 'a multi-megabyte source');
    assert.ok(out.buffer.length < 1024 * 1024, `PDF of ${out.buffer.length} bytes`);
    assert.ok(!warnings.some((w) => w.startsWith('Picture wider than the page') || w.startsWith('Wider than the page') || w.startsWith('Cut off')), warnings.join('\n'));
    assert.ok(!warnings.some((w) => w.startsWith('Picture prints soft')), warnings.join('\n'));
});
