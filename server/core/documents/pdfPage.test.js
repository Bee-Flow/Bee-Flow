'use strict';

/**
 * The text of a PDF as a page (pdfPage.mts): paragraphs, headings and lists read off the layout.
 *
 * Run: cd server && node --test core/documents/pdfPage.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { linesOf, pdfHtml, readPdf } = require('./pdfPage.mts');

/** A page from lines `[text, options]`; each takes the usual distance unless it says otherwise. */
function page(...lines) {
    let y = 800;
    return {
        height: 842,
        lines: lines.map((line) => {
            const [text, o = {}] = Array.isArray(line) ? line : [line];
            const size = o.size || 10;
            y -= o.gap || size * 1.2;
            return { text, x: o.x || 50, endX: o.endX || 500, y, size, columns: o.columns === true, bullet: o.bullet };
        }),
    };
}

test('the lines of a paragraph become one text; a larger gap starts the next', () => {
    assert.equal(pdfHtml([page('The office moves in', 'January. Everyone packs', ['their own desk.', { endX: 200 }], ['The lease ends on 1 March.', { gap: 24 }])]),
        '<p>The office moves in January. Everyone packs their own desk.</p><p>The lease ends on 1 March.</p>');
});

test('a line that ended early ends the paragraph, unless its sentence goes on', () => {
    assert.equal(pdfHtml([page(['Dear Anna,', { endX: 120 }], 'Thank you for your letter about', ['the move', { endX: 120 }], 'to the new office.')]),
        '<p>Dear Anna,</p><p>Thank you for your letter about the move to the new office.</p>');
});

test('larger type is a heading, the largest first, over two lines too', () => {
    assert.equal(pdfHtml([page(['Plan for', { size: 24 }], ['the move', { size: 24 }], ['Costs', { size: 14, gap: 30 }], ['Moving costs EUR 41,200.', { gap: 20 }])]),
        '<h1>Plan for the move</h1><h2>Costs</h2><p>Moving costs EUR 41,200.</p>');
});

test('page numbers and what runs along every page are left out; a sentence goes on over the page', () => {
    const body = [['The lease of the old office ends', 'in March, and the new one is'], ['ready in January, so there is', ['time to move.', { endX: 200 }]], ['Every team packs its own', ['room.', { endX: 100 }]]];
    const pages = body.map((lines, n) => page('Example Ltd', ...(n === 1 ? [] : [[`Chapter ${n + 1}`, { size: 18, gap: 30 }]]), ...lines, [`Page ${n + 1} of 3`, { gap: 60, size: 8 }]));
    assert.equal(pdfHtml(pages), '<h1>Chapter 1</h1><p>The lease of the old office ends in March, and the new one is ready in January, so there is time to move.</p><h1>Chapter 3</h1><p>Every team packs its own room.</p>');
});

test('a number that is the whole text stays', () => {
    assert.equal(pdfHtml([page('2027')]), '<p>2027</p>');
});

test('bullets are a list, with the rest of an item under it', () => {
    assert.equal(pdfHtml([page('Bring:', ['• a chair that', { x: 60 }], ['folds', { x: 70, endX: 100 }], ['• a lamp', { x: 60, endX: 120 }], ['That is all.', { gap: 24 }])]),
        '<p>Bring:</p><ul><li><p>a chair that folds</p></li><li><p>a lamp</p></li></ul><p>That is all.</p>');
});

test('columns keep their lines', () => {
    assert.equal(pdfHtml([page(['Chair EUR 120', { columns: true }], ['Desk EUR 300', { columns: true }])]), '<p>Chair EUR 120<br>Desk EUR 300</p>');
});

test('a word cut at the end of a line is whole again, and what looks like markup stays text', () => {
    assert.equal(pdfHtml([page('An inter-', 'national firm with in-', 'en uitvoer and <b>')]), '<p>An international firm with in- en uitvoer and &lt;b&gt;</p>');
});

test('pieces of text become lines: what is on one row, with its bullet wherever it was drawn', () => {
    const item = (str, x, y, width) => ({ str, width, transform: [10, 0, 0, 10, x, y] });
    const lines = linesOf([item('The', 60, 700, 20), item('office', 83, 700, 30), item('moves', 60, 688, 30), item('EUR 9', 300, 688, 30), item('•', 50, 700, 4)]);
    assert.deepEqual(lines.map((l) => [l.text, l.bullet === true, l.columns]), [['The office', true, false], ['moves EUR 9', false, true]]);
});

test('a real PDF is read with its sizes', async () => {
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    const done = new Promise((resolve) => { doc.on('end', resolve); });
    doc.fontSize(20).text('The move').moveDown().fontSize(10).text('Everyone packs their own desk and labels the boxes. '.repeat(6).trim());
    doc.end();
    await done;
    assert.equal(pdfHtml(await readPdf(Buffer.concat(chunks))), `<h1>The move</h1><p>${'Everyone packs their own desk and labels the boxes. '.repeat(6).trim()}</p>`);
});

test('readPdf with only: the lines of the pages named, in that order; a page that does not exist is left out', async () => {
    const { PDFDocument, StandardFonts } = require('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const word of ['One', 'Two', 'Three']) doc.addPage([300, 300]).drawText(word, { x: 20, y: 200, size: 14, font });
    const bytes = Buffer.from(await doc.save());
    const pages = await readPdf(bytes, [3, 2, 9]);
    assert.deepEqual(pages.map((p) => p.lines.map((l) => l.text).join(' ')), ['Three', 'Two']);
});
