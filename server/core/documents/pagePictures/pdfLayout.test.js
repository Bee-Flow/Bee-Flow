// @typecheck
/**
 * office_inspect view "layout" for a PDF (./pdfLayout.mts through ../officeInspect.mts): a few
 * lines of size, text area, fonts, colours and picture boxes, no text of the document.
 *
 * Run: cd server && node --test core/documents/pagePictures/pdfLayout.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { pdfLayoutText, paperName, fontNameOf } = require('./pdfLayout.mts');
const { inspectFile } = require('../officeInspect.mts');
const { quotePdf } = require('../../../testUtils/pagePictureFixtures.mts');

test('a two-page quote in under 1,500 characters, without its text', async () => {
    const { bytes } = await quotePdf({ logo: true });
    const text = await pdfLayoutText(bytes);
    assert.ok(text.length < 1500, `${text.length} characters`);
    assert.ok(text.startsWith('pages 2 · A4 portrait 595×842 pt'));
    assert.ok(text.includes('Helvetica 14'));
    assert.ok(text.includes('240×96 px'));
    for (const secret of ['Jan Jansen', 'NL91', 'example.com']) assert.ok(!text.includes(secret));
});

test('paper names and font names', () => {
    assert.strictEqual(paperName(842, 595), 'A4 landscape 842×595 pt');
    assert.strictEqual(paperName(960, 540), 'landscape 960×540 pt');
    assert.strictEqual(fontNameOf('ABCDEF+Arial-BoldMT'), 'Arial-BoldMT');
    assert.strictEqual(fontNameOf(undefined), 'unknown');
});

test('office_inspect answers view "layout" for a PDF with the layout lines', async () => {
    const deps = /** @type {any} */ ({
        readPdfMetadata: async () => ({ readable: true }), pdfLayout: async () => 'pages 1 · A4 portrait 595×842 pt',
        limits: { inspectMaxChars: 40_000, inspectMaxRows: 200 },
    });
    const file = { name: 'Quote.pdf', version: 1, storageKey: 'users/u1/q.pdf', kind: /** @type {const} */ ('pdf') };
    const out = await inspectFile(file, Buffer.from('%PDF'), { view: 'layout' }, deps);
    assert.deepStrictEqual(out, { file: { name: 'Quote.pdf', version: 1 }, view: 'layout', format: 'pdf', layout: 'pages 1 · A4 portrait 595×842 pt' });
    const without = await inspectFile(file, Buffer.from('%PDF'), { view: 'layout' }, { ...deps, pdfLayout: undefined });
    assert.ok(typeof without.error === 'string');
});
