/**
 * The page defaults and the layout lint of a designed document, on a real Chromium (opt-in):
 *
 *   DOCUMENT_BROWSER=$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
 *     node --test core/documents/render/layoutChromium.test.js
 *
 * The document is a quote as a model rebuilds it from a customer's PDF (testUtils/quoteFixture.js): a title in a flex
 * row beside a table that is 100% wide, an acceptance block that does not fit page 1, a footer that sits where the
 * text ends. The render is the real renderStyledHtmlToPdf, with the browser provider replaced by a local Chromium.
 */

'use strict';

require('../../../boot/featureModules');
const { registerFeatureModules } = require('../../featureModules');
const test = require('node:test');
const assert = require('node:assert/strict');

const executablePath = process.env.DOCUMENT_BROWSER;

// The renderer asks for its browser by name (core/featureModules.js): here it is a local Chromium.
let launched = null;
registerFeatureModules({
    'services/browserProvider': () => ({
        withContext: async (_opts, fn) => {
            launched = launched || await require('playwright').chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
            const context = await launched.newContext();
            try { return await fn(context); } finally { await context.close(); }
        },
    }),
});

const sharp = require('sharp');
const { composeDocument } = require('../../../services/documentCompose');
const { renderStyledHtmlToPdf } = require('./documentPdf');
const { probeLayout, layoutWarnings, rawLayoutOf } = require('./layoutLint.mts');
const { quoteBody, QUOTE_CSS } = require('../../../testUtils/quoteFixture');

test.after(async () => { if (launched) await launched.close(); });

const logoDataUrl = async () => {
    const png = await sharp({ create: { width: 600, height: 220, channels: 4, background: { r: 31, g: 78, b: 90, alpha: 1 } } }).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
};

/** Where each text of each page sits (fractions of the page, from the top), by page. */
async function textsByPage(buffer) {
    const { withPdf, readPage } = require('../pagePictures/pdfPages.mts');
    return withPdf(buffer, async (doc, OPS) => {
        const pages = [];
        for (let n = 1; n <= doc.numPages; n++) pages.push((await readPage(doc, n, OPS)).items.map((i) => ({ text: i.s, top: i.box[1], bottom: i.box[3] })));
        return pages;
    });
}

async function renderQuote({ css = QUOTE_CSS, body } = {}) {
    const html = composeDocument({ bodyHtml: body ?? quoteBody(await logoDataUrl()), css, name: 'Offerte', settings: {} });
    const out = await renderStyledHtmlToPdf({ html, allowFallback: false, inspectPage: probeLayout });
    const pages = await textsByPage(out.buffer);
    return { out, pages, warnings: layoutWarnings(rawLayoutOf(out.inspected), { pages: pages.length, pageChars: pages.map((p) => p.reduce((n, i) => n + i.text.length, 0)) }) };
}

const FOOTER = 'B.V. · Industrieweg 14 · 3846 AB Harderwijk · KvK';
const join = (items) => items.map((i) => i.text).join(' ').split(' ').filter(Boolean).join(' ');
const has = (page, text) => join(page).toLowerCase().includes(text.toLowerCase());
const bottom = (page) => page.filter((i) => i.top > 0.9);

test('the quote: the lint names the title that touches the label column', { skip: !executablePath }, async () => {
    const { warnings } = await renderQuote();
    assert.ok(warnings.some((w) => w.startsWith("'Offerte' touches 'Offertenummer'")), warnings.join('\n'));
});

test('the quote: the footer is the bottom of every page, once per page', { skip: !executablePath }, async () => {
    const { pages } = await renderQuote();
    assert.ok(pages.length >= 2, 'a two-page quote');
    for (const [i, page] of pages.entries()) {
        assert.ok(has(bottom(page), FOOTER), `page ${i + 1}: the footer sits in the bottom tenth`);
        assert.strictEqual(join(page).split(FOOTER).length - 1, 1, `page ${i + 1}: once`);
    }
});

test('the quote: the acceptance block does not sit alone on the last page, and the lint says nothing about it', { skip: !executablePath }, async () => {
    const { pages, warnings } = await renderQuote();
    const last = pages.at(-1);
    assert.ok(has(last, 'Akkoord') && has(last, 'Handtekening'), 'the block is whole on the last page');
    assert.ok(has(last, 'Planning') || has(last, 'Betalingsvoorwaarden'), 'with the block before it');
    assert.ok(!warnings.some((w) => w.includes('holds only')), warnings.join('\n'));
});

test('a footer element stays in the flow when the document says so', { skip: !executablePath }, async () => {
    const body = quoteBody(await logoDataUrl()).replace('<footer class="foot">', '<footer class="foot doc-footer-flow">');
    const { pages } = await renderQuote({ body });
    assert.strictEqual(pages.filter((p) => has(p, FOOTER)).length, 1, 'once, at the end of the text');
    assert.ok(!pages.some((p) => has(bottom(p), FOOTER)), 'not at the bottom of the page');
});

test('a totals row (tfoot) is printed once, under the last row; repeat-foot opts in to every page', { skip: !executablePath }, async () => {
    const rows = Array.from({ length: 70 }, (_, i) => `<tr><td>Regel ${i + 1}</td><td>${i + 1},00</td></tr>`).join('');
    const table = (cls) => `<table class="${cls}"><thead><tr><th>Omschrijving</th><th>Bedrag</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Totaalregel</td><td>9.999,00</td></tr></tfoot></table>`;
    const count = (pages) => pages.filter((p) => has(p, 'Totaalregel')).length;
    const once = await renderQuote({ css: '', body: table('lines') });
    assert.ok(once.pages.length >= 2);
    assert.strictEqual(count(once.pages), 1);
    assert.ok(has(once.pages.at(-1), 'Totaalregel'), 'under the last row');
    const every = await renderQuote({ css: '', body: table('lines repeat-foot') });
    assert.strictEqual(count(every.pages), every.pages.length);
});

test('a long table followed by an acceptance block still runs over pages and keeps the block whole', { skip: !executablePath }, async () => {
    const rows = Array.from({ length: 70 }, (_, i) => `<tr><td>Regel ${i + 1}</td><td>${i + 1},00</td></tr>`).join('');
    const body = `<table><thead><tr><th>Omschrijving</th><th>Bedrag</th></tr></thead><tbody>${rows}</tbody></table><section class="sign"><h3>Akkoord</h3><p>Naam en datum</p><p>Handtekening</p></section>`;
    const { pages } = await renderQuote({ css: '', body });
    assert.ok(pages.length >= 2);
    const where = pages.findIndex((p) => has(p, 'Akkoord'));
    assert.ok(has(pages[where], 'Handtekening'), 'whole on one page');
    assert.ok(pages[where].filter((i) => i.text.startsWith('Regel')).length >= 1, 'with rows of the table before it');
});
