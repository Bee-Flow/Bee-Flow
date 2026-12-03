// @typecheck
/**
 * pdf.js reads the standard fonts and CMaps it ships (./pdfToImages.js PDF_FONT_OPTIONS), so a
 * PDF that names Helvetica without embedding it draws its text from those files, not from
 * whatever fonts the host has: the server image has none.
 *
 * Run: cd server && node --test core/documents/pdfToImages.fonts.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { openPdfDocument, drawPdfPage, loadCanvas, PDF_FONT_OPTIONS } = require('./pdfToImages');
const { quotePdf } = require('../../testUtils/pagePictureFixtures.mts');

test('the font options point at files pdfjs-dist ships, and system fonts are not used', () => {
    assert.strictEqual(PDF_FONT_OPTIONS.useSystemFonts, false);
    assert.ok(fs.existsSync(path.join(PDF_FONT_OPTIONS.standardFontDataUrl, 'FoxitSans.pfb')) || fs.existsSync(path.join(PDF_FONT_OPTIONS.standardFontDataUrl, 'LiberationSans-Regular.ttf')));
    assert.ok(fs.readdirSync(PDF_FONT_OPTIONS.cMapUrl).some((f) => f.endsWith('.bcmap')));
});

test('a non-embedded Helvetica is drawn from the shipped font file', async () => {
    const { bytes } = await quotePdf();
    const task = await openPdfDocument(bytes);
    try {
        const doc = await task.promise;
        const page = await doc.getPage(1);
        const mod = /** @type {typeof import('@napi-rs/canvas')} */ (loadCanvas());
        const { ctx, width } = await drawPdfPage(page, mod, { scale: 1, background: '#FFFFFF' });
        /** @type {any[]} */
        const fonts = [];
        for (const [, value] of /** @type {Iterable<[string, any]>} */ (/** @type {unknown} */ (page.commonObjs))) if (value && value.loadedName) fonts.push(value);
        assert.ok(fonts.length > 0);
        assert.ok(fonts.every((f) => f.missingFile === false), 'no font falls back to the host');
        const strip = ctx.getImageData(60, 95, Math.min(250, width - 60), 30).data;
        let dark = 0;
        for (let i = 0; i < strip.length; i += 4) if ((strip[i] ?? 255) < 128) dark += 1;
        assert.ok(dark > 100, 'the text is drawn');
    } finally {
        await task.destroy();
    }
});
