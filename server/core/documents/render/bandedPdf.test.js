/**
 * Printing a designed document with its page header and footer (core/documents/render/bandedPdf.mts): which templates
 * go to Chromium, and how a header that shows from page 2 on is made from two prints.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');

const { printWithBands, withoutHeaderOnFirstPage } = require('./bandedPdf.mts');

/** A PDF whose pages are as wide as the labels say, so a page can be told apart by its width. */
async function pdfOf(widths) {
    const doc = await PDFDocument.create();
    for (const w of widths) doc.addPage([w, 300]);
    return Buffer.from(await doc.save());
}
const widthsOf = async (buffer) => (await PDFDocument.load(buffer)).getPages().map((p) => p.getWidth());

const fakePage = (answers) => {
    const calls = [];
    return { calls, pdf: async (options) => { calls.push(options); return answers[Math.min(calls.length - 1, answers.length - 1)]; } };
};

test('a header on every page is one print with both templates', async () => {
    const page = fakePage([Buffer.from('pdf')]);
    const out = await printWithBands(page, { footer: { template: 'F' }, header: { template: 'H', firstPageOnly: false } });
    assert.strictEqual(out.toString(), 'pdf');
    assert.strictEqual(page.calls.length, 1);
    assert.deepStrictEqual([page.calls[0].displayHeaderFooter, page.calls[0].headerTemplate, page.calls[0].footerTemplate, page.calls[0].preferCSSPageSize], [true, 'H', 'F', true]);
});

test('no header and no footer: nothing is drawn in the margins', async () => {
    const page = fakePage([Buffer.from('pdf')]);
    await printWithBands(page, { footer: null, header: null });
    assert.deepStrictEqual([page.calls[0].displayHeaderFooter, page.calls[0].headerTemplate, page.calls[0].footerTemplate], [false, '<span></span>', '<span></span>']);
});

test('a header from page 2 on is printed twice and the first page comes from the print without it', async () => {
    const plain = await pdfOf([101, 101, 101]);
    const full = await pdfOf([202, 202, 202]);
    const page = fakePage([plain, full]);
    const out = await printWithBands(page, { footer: { template: 'F' }, header: { template: 'H', firstPageOnly: true } });
    assert.deepStrictEqual(await widthsOf(out), [101, 202, 202]);
    assert.deepStrictEqual(page.calls.map((c) => c.headerTemplate), ['<span></span>', 'H']);
    assert.ok(page.calls.every((c) => c.footerTemplate === 'F' && c.displayHeaderFooter === true), 'the footer is on both');
});

test('a document of one page has no page 2: the print without the header is the answer', async () => {
    const plain = await pdfOf([101]);
    const page = fakePage([plain, await pdfOf([202])]);
    assert.strictEqual(await printWithBands(page, { footer: null, header: { template: 'H', firstPageOnly: true } }), plain);
    assert.strictEqual(page.calls.length, 1);
    assert.strictEqual(page.calls[0].displayHeaderFooter, false);
});

test('two prints that do not agree on the page count, or a merge that fails, keep the header on every page', async () => {
    assert.deepStrictEqual(await widthsOf(await withoutHeaderOnFirstPage(await pdfOf([202, 202, 202]), await pdfOf([101, 101]))), [202, 202, 202]);
    const warnings = [];
    const page = fakePage([Buffer.from('not a pdf'), Buffer.from('the header on every page')]);
    const out = await printWithBands(page, { footer: null, header: { template: 'H', firstPageOnly: true } }, (m) => warnings.push(m));
    assert.strictEqual(out.toString(), 'the header on every page');
    assert.match(warnings[0], /could not be left off page 1/);
});
