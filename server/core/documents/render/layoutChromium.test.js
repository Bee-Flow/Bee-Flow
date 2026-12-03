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
const { probeLayout, layoutWarnings, rawLayoutOf, pageStarts } = require('./layoutLint.mts');
const { pageHeaderInfo, headerPresence } = require('./pageHeader.mts');
const { starters } = require('../documentStarters');
const { quoteBody, QUOTE_CSS } = require('../../../testUtils/quoteFixture');

test.after(async () => { if (launched) await launched.close(); });

const logoDataUrl = async (width = 600, height = 220) => {
    const png = await sharp({ create: { width, height, channels: 4, background: { r: 31, g: 78, b: 90, alpha: 1 } } }).png().toBuffer();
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

// ── Page header (J2) ───────────────────────────────────────────────────────────────────────────

const HEADER_TEXT = 'Voltaris Installatietechniek B.V. · Industrieweg 14 · Harderwijk';
const rowsTable = (n = 80) => `<table class="lines"><thead><tr><th>Omschrijving</th><th>Bedrag</th></tr></thead><tbody>${Array.from({ length: n }, (_, i) => `<tr><td>Regel ${i + 1}</td><td>${i + 1},00</td></tr>`).join('')}</tbody></table>`;
const headerBody = (logo, cls = 'doc-header doc-header-repeat') => `<header class="${cls}" style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #999;padding-bottom:6px;margin-bottom:8px"><img src="${logo}" alt="Logo" style="height:46px;width:auto"><span>${HEADER_TEXT}</span></header><h1>Offerte</h1>${rowsTable()}`;
/** Like has(), blind to spaces: the PDF text of a word with a ligature ("ff") comes in pieces. */
const hasText = (page, text) => join(page).split(' ').join('').toLowerCase().includes(text.split(' ').join('').toLowerCase());
const atTop = (page) => page.filter((i) => i.top < 0.12);

/** The images embedded in each page of a PDF: [{ width, height }] by page (pixels of the picture itself). */
async function imagesByPage(buffer) {
    const { PDFDocument, PDFName, PDFRef } = require('pdf-lib');
    const doc = await PDFDocument.load(buffer);
    return doc.getPages().map((page) => {
        const found = [];
        const walk = (resources, depth) => {
            if (!resources || depth > 3) return;
            for (const key of ['XObject', 'Pattern']) {
                const group = resources.lookup(PDFName.of(key));
                if (!group || typeof group.entries !== 'function') continue;
                for (const [, ref] of group.entries()) {
                    const object = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
                    const dict = object.dict;
                    if (dict && dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) found.push({ width: dict.lookup(PDFName.of('Width')).asNumber(), height: dict.lookup(PDFName.of('Height')).asNumber() });
                    else if (dict) walk(dict.lookup(PDFName.of('Resources')), depth + 1);
                }
            }
        };
        walk(page.node.Resources(), 0);
        return found;
    });
}

test('a header element repeats at the top of every page, once per page, and the page count and the lint see the grown margin', { skip: !executablePath }, async () => {
    const logo = await logoDataUrl();
    const withHeader = await renderQuote({ css: '', body: headerBody(logo) });
    const without = await renderQuote({ css: '', body: headerBody(logo, 'doc-header') });
    assert.ok(withHeader.pages.length >= 2);
    for (const [i, page] of withHeader.pages.entries()) {
        assert.ok(has(atTop(page), HEADER_TEXT), `page ${i + 1}: the header sits in the top tenth`);
        assert.strictEqual(join(page).split(HEADER_TEXT).length - 1, 1, `page ${i + 1}: once`);
    }
    assert.strictEqual(without.pages.filter((p) => has(p, HEADER_TEXT)).length, 1, 'a plain doc-header is a letterhead: page 1 only');
    const raw = rawLayoutOf(withHeader.out.inspected);
    const plain = rawLayoutOf(without.out.inspected);
    assert.ok(raw.contentH < plain.contentH - 30, `the content box is shorter by the header: ${raw.contentH} vs ${plain.contentH}`);
    assert.ok(withHeader.pages.length >= without.pages.length);
    assert.strictEqual(pageStarts(raw.height, raw.contentH, raw.breaks).length + 1, withHeader.pages.length, 'the lint counts the pages the PDF has');
    assert.deepStrictEqual(pageHeaderInfo(raw), { repeats: true, firstPageOnly: false, text: HEADER_TEXT });
    assert.deepStrictEqual(pageHeaderInfo(composeDocument({ bodyHtml: headerBody(logo), css: '', name: 'x', settings: {} })), { repeats: true, firstPageOnly: false, text: HEADER_TEXT });
    assert.deepStrictEqual(headerPresence(pageHeaderInfo(raw), withHeader.pages.map(join)).map((p) => [p.expected, p.found]), withHeader.pages.map(() => [true, true]));
});

test('replay: a letterhead with <br> lines repeats; its copy pasted above page 2\'s text leaves the flow, and the header is found on every page', { skip: !executablePath }, async () => {
    const lines = ['Industrieweg 14 · 3846 AB Harderwijk', 'KvK 91234567 · btw NL864209317B01', 'info@voltaris-installatie.example'];
    const letterhead = (logo) => `<header class="doc-header-repeat"><table class="letterhead"><tr><td><img src="${logo}" alt="Logo" style="width:60mm"></td><td style="text-align:right">${lines.join('<br>')}</td></tr></table></header>`;
    const logo = await logoDataUrl();
    const body = `${letterhead(logo)}<section class="page page-1"><h1>Offerte</h1>${rowsTable(12)}</section><section class="page page-2" style="break-before:page">${letterhead(logo)}<h2>Totalen</h2><p>Totaal incl. btw € 2.186,95</p></section>`;
    const { out, pages } = await renderQuote({ css: '', body });
    assert.strictEqual(pages.length, 2);
    for (const [i, page] of pages.entries()) assert.strictEqual(join(page).split(lines[1]).length - 1, 1, `page ${i + 1}: the letterhead once`);
    const raw = rawLayoutOf(out.inspected);
    assert.strictEqual(raw.header.text, lines.join(' '), 'the <br> lines stay separate words');
    assert.deepStrictEqual(headerPresence(pageHeaderInfo(raw), pages.map(join)).map((p) => [p.expected, p.found]), [[true, true], [true, true]]);
});

test('a logo in the header prints sharp on every page', { skip: !executablePath }, async () => {
    const logo = await logoDataUrl(600, 220);
    const { out, pages } = await renderQuote({ css: '', body: headerBody(logo) });
    const images = await imagesByPage(out.buffer);
    assert.strictEqual(images.length, pages.length);
    for (const [i, found] of images.entries()) {
        assert.ok(found.some((img) => img.width >= 300), `page ${i + 1}: the logo is embedded at its own size, not as a thumbnail: ${JSON.stringify(found)}`);
    }
});

test('a header that is a logo picture on a background (the house style logo) prints on every page', { skip: !executablePath }, async () => {
    const logo = await logoDataUrl(600, 600);
    const body = `<header class="doc-header doc-header-repeat" style="display:flex;justify-content:space-between"><div class="doc-logo" style="width:18mm;aspect-ratio:1/1;background-image:url(${logo});background-size:contain"></div><span>${HEADER_TEXT}</span></header><h1>Offerte</h1>${rowsTable()}`;
    const { out, pages } = await renderQuote({ css: '', body });
    const images = await imagesByPage(out.buffer);
    for (const [i, found] of images.entries()) assert.ok(found.some((img) => img.width >= 300), `page ${i + 1}: the logo is painted at its own size: ${JSON.stringify(found)}`);
    for (const [i, page] of pages.entries()) assert.ok(has(atTop(page), HEADER_TEXT), `page ${i + 1}`);
});

test('a header logo with too few pixels is named by the lint, as one in the text is', { skip: !executablePath }, async () => {
    const { warnings } = await renderQuote({ css: '', body: headerBody(await logoDataUrl(100, 37)) });
    assert.ok(warnings.some((w) => w.startsWith('Picture prints soft: img') && w.includes('about 77 pixels per inch')), warnings.join('\n'));
});

test('doc-header-rest: absent on page 1, a small running line on page 2 and later', { skip: !executablePath }, async () => {
    const logo = await logoDataUrl();
    const body = `<div class="letterhead doc-header-flow"><img src="${logo}" alt="Logo" style="height:60px"> Briefhoofd van pagina een</div><div class="doc-header-rest" style="font-size:9pt;border-bottom:1px solid #999">${HEADER_TEXT}</div><h1>Offerte</h1>${rowsTable()}`;
    const { out, pages } = await renderQuote({ css: '', body });
    assert.ok(pages.length >= 2);
    assert.ok(!has(pages[0], HEADER_TEXT), 'page 1 has no running line');
    for (const [i, page] of pages.slice(1).entries()) assert.ok(has(atTop(page), HEADER_TEXT), `page ${i + 2}: the running line`);
    assert.ok(has(pages[0], 'Briefhoofd van pagina een'), 'the letterhead stays on page 1');
    assert.ok(!pages.slice(1).some((p) => has(p, 'Briefhoofd van pagina een')), 'and only there');
    assert.deepStrictEqual(pageHeaderInfo(rawLayoutOf(out.inspected)), { repeats: true, firstPageOnly: true, text: HEADER_TEXT });
    assert.deepStrictEqual(headerPresence(pageHeaderInfo(rawLayoutOf(out.inspected)), pages.map(join)).map((p) => [p.expected, p.found]), pages.map((_, i) => [i > 0, i > 0]));
});

test('a header that is tall, in the middle of the text or switched off is not lifted', { skip: !executablePath }, async () => {
    const tall = await renderQuote({ css: '', body: `<header class="doc-header-repeat" style="height:120mm;background:#eee">Reuzenkop</header>${rowsTable()}` });
    assert.strictEqual(tall.pages.filter((p) => has(p, 'Reuzenkop')).length, 1);
    const middle = await renderQuote({ css: '', body: `${rowsTable(60)}<header class="doc-header-repeat">Midden in de tekst</header>${rowsTable(20)}` });
    assert.strictEqual(middle.pages.filter((p) => has(p, 'Midden in de tekst')).length, 1);
    const off = await renderQuote({ css: '.doc-header { display: none }', body: `<header class="doc-header doc-header-repeat">${HEADER_TEXT}</header>${rowsTable()}` });
    assert.ok(!off.pages.some((p) => has(p, HEADER_TEXT)));
    assert.strictEqual(pageHeaderInfo(composeDocument({ bodyHtml: `<header class="doc-header doc-header-repeat">${HEADER_TEXT}</header>`, css: '.doc-header { display: none }', name: 'x', settings: {} })).repeats, false);
});

// ── Labels and small text (J1) ─────────────────────────────────────────────────────────────────

const META = [['Offertenummer', '2026-0412'], ['Datum', '24 november 2026'], ['Geldig tot', '24 december 2026']];
const metaRows = () => META.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('');

test('doc-meta keeps label and value together beside a title; a full-width table spreads them and is named', { skip: !executablePath }, async () => {
    const title = '<div style="display:flex;justify-content:space-between;align-items:flex-start"><h1>Offerte</h1>';
    const dl = await renderQuote({ css: '', body: `${title}<dl class="doc-meta">${META.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div><p>Tekst.</p>` });
    const table = await renderQuote({ css: '', body: `${title}<table class="doc-meta">${metaRows()}</table></div><p>Tekst.</p>` });
    const spread = await renderQuote({ css: 'th { text-align: left } td { text-align: right }', body: `<h1>Offerte</h1><table>${metaRows()}</table>` });
    for (const run of [dl, table]) {
        assert.ok(!run.warnings.some((w) => w.includes('from its value') || w.includes('too small')), run.warnings.join('\n'));
        const rows = run.pages[0];
        const label = rows.find((i) => i.text === 'ertenummer');
        const value = rows.find((i) => i.text === '2026-0412');
        assert.ok(label && value, 'label and value are on the page');
        assert.ok(Math.abs(label.top - value.top) < 0.005, 'on one line');
    }
    assert.ok(spread.warnings.some((w) => /^'Offertenummer' sits \d+ mm from its value '2026-0412'\. Put label and value next to each other/.test(w)), spread.warnings.join('\n'));
    const raw = rawLayoutOf(dl.out.inspected);
    assert.deepStrictEqual(raw.labels, []);
});

test('text below 8 pt is named with its size', { skip: !executablePath }, async () => {
    const { warnings } = await renderQuote({ css: '', body: '<h1>Offerte</h1><p style="font-size:6pt">Offertenummer</p><p style="font-size:8pt">Datum</p><p>Tekst<sup style="font-size:5pt">1</sup></p>' });
    assert.ok(warnings.includes("'Offertenummer' is 6 pt: too small to read in print. Set it to at least 8 pt (font-size: 8pt or more)."), warnings.join('\n'));
    assert.ok(!warnings.some((w) => w.includes("'Datum'") || w.includes("'1'")), warnings.join('\n'));
});

test('a totals block that spreads its labels on purpose is not named', { skip: !executablePath }, async () => {
    const body = '<div class="totals" style="width:100%"><div style="display:flex;justify-content:space-between"><span>Subtotaal:</span><span>€ 1.807,40</span></div></div><div style="display:flex;justify-content:space-between"><span>Totaal:</span><span>€ 2.186,95</span></div>';
    const { warnings } = await renderQuote({ css: '', body });
    assert.ok(!warnings.some((w) => w.includes('from its value')), warnings.join('\n'));
});

const filled = (html) => html.split('{{summary}}').join(Array.from({ length: 40 }, (_, i) => `Zin ${i + 1} van een lange samenvatting die de pagina vult.`).join(' ').repeat(6))
    .split('{{customer.name}}').join('Acme').split('{{date}}').join('1 mei');

test('no starter document gets a label or small-text warning, and a starter keeps its letterhead on page 1 only', { skip: !executablePath }, async () => {
    for (const locale of ['en', 'nl']) {
        for (const starter of starters(locale).filter((s) => s.docType !== 'presentation')) {
            const run = await renderQuote({ css: starter.css || '', body: filled(starter.bodyHtml) });
            assert.deepStrictEqual(run.warnings.filter((w) => w.includes('from its value') || w.includes('too small')), [], `${locale} ${starter.id}: ${run.warnings.join(' | ')}`);
            const raw = rawLayoutOf(run.out.inspected);
            assert.strictEqual(pageHeaderInfo(raw).repeats, false, `${locale} ${starter.id}: its header is not lifted`);
            assert.ok(run.pages.length >= 2, `${locale} ${starter.id}: two pages`);
            const letterhead = `${starter.name} · 1 mei`;
            assert.strictEqual(run.pages.filter((p) => hasText(p, letterhead)).length, 1, `${locale} ${starter.id}: the letterhead is on page 1 only`);
            assert.ok(hasText(run.pages[0], letterhead) && atTop(run.pages[0]).length > 0, `${locale} ${starter.id}: at the top of page 1`);
        }
    }
});

test('a starter\'s footer is the bottom of every page (the footer lift), not printed once at the end', { skip: !executablePath }, async () => {
    const starter = starters('en').find((s) => s.id === 'letter');
    const lifted = await renderQuote({ css: starter.css || '', body: filled(starter.bodyHtml) });
    const inFlow = await renderQuote({ css: starter.css || '', body: filled(starter.bodyHtml).replace('class="doc-footer"', 'class="doc-footer doc-footer-flow"') });
    const FOOT = 'Acme · 1 mei';
    assert.deepStrictEqual(lifted.pages.map((p) => has(bottom(p), FOOT)), lifted.pages.map(() => true), 'on every page, at the bottom');
    assert.deepStrictEqual(inFlow.pages.map((p) => has(p, FOOT)), inFlow.pages.map((_, i) => i === inFlow.pages.length - 1), 'once, after the last text');
});

// ── Cut off at the content box, header band over the text (round 3) ──────────────────────────────

test('a block that ends in the right margin is named: print cuts it off at the content box', { skip: !executablePath }, async () => {
    const { warnings, pages } = await renderQuote({ css: '', body: '<p>Intro</p><div style="margin-right:-20px;text-align:right">Totaal incl. btw € 2.186,95</div>' });
    assert.ok(warnings.some((w) => w.startsWith('Wider than the page by 2')), warnings.join('\n'));
    assert.ok(!hasText(pages[0], '2.186,95'), 'the PDF has lost the end of the amount: it really is cut off');
});

test('a repeated header taller in print than its measured box runs into the first heading: named from the PDF', { skip: !executablePath }, async () => {
    const { readPdf } = require('../pdfPage.mts');
    const { bandOverlaps } = require('./pdfTextLayout.mts');
    // A fixed height on the header is the box the page measures; the header template prints its whole text.
    const head = '<header class="doc-header-repeat" style="height:9mm"><div style="font-size:20pt;font-weight:700">Voltaris</div>'
        + '<div style="font-size:9pt">Industrieweg 14 · 3846 AB Harderwijk | info@voltaris-installatie.example</div></header>';
    const run = await renderQuote({ css: '@page { size: A4; margin: 18mm 16mm; } h2 { margin-top: 0 }', body: `${head}<h2>Betalingsvoorwaarden</h2>${rowsTable(60)}` });
    const pdf = await readPdf(run.out.buffer);
    const header = rawLayoutOf(run.out.inspected).header;
    assert.ok(header, 'the header is lifted');
    const overlaps = bandOverlaps(pdf, header.text);
    const where = pdf[0].lines.filter((l) => l.y > 700).map((l) => `${l.text} ${Math.round(l.y)} ${Math.round(l.size)}`).join('\n');
    assert.ok(overlaps.some((w) => w.includes("overlaps 'Betalingsvoorwaarden'")), `${overlaps.join('\n')}\n${where}`);
});

test('an e-mail address in a narrow column wraps at its hyphen: named from the PDF', { skip: !executablePath }, async () => {
    const { readPdf } = require('../pdfPage.mts');
    const { wrappedAddresses } = require('./pdfTextLayout.mts');
    const run = await renderQuote({ css: '', body: '<p>Intro</p><div style="width:34mm;font-size:10pt">info@voltaris-installatie.example</div><p>Verder</p>' });
    const warnings = wrappedAddresses(await readPdf(run.out.buffer));
    assert.ok(warnings.some((w) => w.includes("'info@voltaris-'")), warnings.join('\n'));
});

test('signature fields: the names sit side by side under room to sign, not above it', { skip: !executablePath }, async () => {
    const body = '<section class="sign"><h3>Akkoord</h3><p>Voor akkoord, naam en datum:</p><div class="sign-row">'
        + '<div class="sign-field"><p>Handtekening opdrachtgever</p></div><div class="sign-field"><p>Jeroen van der Linden, projectleider</p></div></div></section>';
    const { pages } = await renderQuote({ css: '', body });
    const at = (text) => pages[0].find((i) => i.text.includes(text));
    const [label, name, lead] = [at('Handtekening'), at('Jeroen'), at('Voor akkoord')];
    assert.ok(label && name && lead, pages[0].map((i) => i.text).join(' | '));
    assert.ok(Math.abs(label.top - name.top) < 0.005, 'side by side');
    assert.ok(name.top - lead.bottom > 14 / 297, `room to sign between the lead line and the names: ${name.top - lead.bottom}`);
});
