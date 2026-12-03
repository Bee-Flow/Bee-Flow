/**
 * A designed document whose letterhead logo is kept apart from its markup (core/documents/pictures/), rendered for
 * document_download pdf on a real Chromium (opt-in):
 *
 *   DOCUMENT_BROWSER=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
 *     node --test integrations/pdfDeliveryPictures.test.js
 *
 * The stored body names the logo by `asset:img_…`; the render puts it back inside the HTML. The facts a remake is
 * compared on (./pdfDeliveryMade.mts: the header per page, pages that show the letterhead twice, the pictures) are
 * read from that render as for a document that holds its pictures inline.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const executablePath = process.env.DOCUMENT_BROWSER;
const chromium = require('../testUtils/localChromium').useLocalChromium(executablePath);

const { renderAndCheck } = require('./pdfDeliveryMade.mts');
const { defaultPdfDeliveryDeps } = require('./pdfDeliveryDeps.mts');
const { preparePictures } = require('../core/documents/pictures/preparePictures.mts');
const { withDocumentPictures } = require('../core/documents/pictures/inlinePictures.mts');
const { renderFilledDocument } = require('../core/documents/renderFilledDocument');
const { photoPng, dataUrl } = require('../testUtils/pictureFixtures');

test.after(chromium.close);

const LINES = ['Industrieweg 14 · 3846 AB Harderwijk', 'KvK 91234567 · btw NL864209317B01'];
const letterhead = (logo) => `<header class="doc-header-repeat"><table class="letterhead"><tr><td><img src="${logo}" alt="Logo" style="width:50mm"></td><td style="text-align:right">${LINES.join('<br>')}</td></tr></table></header>`;
const rows = (n) => `<table class="lines"><thead><tr><th>Omschrijving</th><th>Bedrag</th></tr></thead><tbody>${Array.from({ length: n }, (_, i) => `<tr><td>Regel ${i + 1}</td><td>${i + 1},00</td></tr>`).join('')}</tbody></table>`;

/** The body with its pictures taken out, and a reader over what was kept (no database). */
async function keptApart(bodyHtml) {
    const prepared = await preparePictures({ bodyHtml, strict: true }, { existing: async () => [], ownImage: async () => null, otherDocument: async () => null });
    const kept = new Map(prepared.add.map((p) => [p.refId, p]));
    const read = async (_id, refs) => new Map(refs.filter((r) => kept.has(r)).map((r) => [r, kept.get(r)]));
    return { bodyHtml: prepared.bodyHtml, read };
}

test('a two-page quote with its letterhead logo kept apart: header on every page, letterhead once per page, the logo counted', { skip: !executablePath }, async () => {
    const logo = dataUrl(await photoPng(600, 220));
    const { bodyHtml, read } = await keptApart(`${letterhead(logo)}<h1>Offerte</h1>${rows(70)}<p>Totaal incl. btw € 2.186,95</p>`);
    assert.ok(bodyHtml.includes('asset:img_') && !bodyHtml.includes('data:image/'), 'the stored body names the logo by reference');

    const doc = { id: 'doc-1', name: 'Offerte', docType: 'quote', bodyHtml, css: '', settings: {} };
    const deps = {
        ...defaultPdfDeliveryDeps(),
        render: async (given, orgId, inspectPage) => renderFilledDocument({ document: await withDocumentPictures(given, read), orgId, format: 'pdf', inspectPage }),
        sourcePages: async () => null,
    };
    const made = await renderAndCheck(doc, { userId: 'alice', orgId: null }, deps);
    assert.ok(!('error' in made), made.error);
    assert.ok(made.quality.pages >= 2, `pages: ${made.quality.pages}`);
    assert.equal(made.quality.measured, true);
    assert.equal(made.quality.header, 'all', made.pageFacts.join('\n'));
    assert.equal(made.quality.doubled, 0, made.pageFacts.join('\n'));
    assert.ok(made.quality.pictures >= 1, 'the logo is in the laid-out page');
    assert.ok(!made.warnings.some((w) => w.startsWith('Picture')), made.warnings.join('\n'));
});
