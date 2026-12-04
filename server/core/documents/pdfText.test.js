/**
 * core/documents/pdfText.mts: replace_text on a PDF changes a run of text where it stands. Fixtures are made here:
 * an invoice in a standard font (no widths in the file) with right-aligned amounts and a total, the same in an
 * embedded subset font (a font that holds only the glyphs it draws), and invisible text over a picture (a scan).
 * Every result is read back with the page model: the new text is there, the old one is gone, a right-aligned amount
 * keeps its right edge, and every other object on the page is where it was.
 *
 * Run: cd server && node --test core/documents/pdfText.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fontkit = require('fontkit');
const { PDFDocument, PDFName, StandardFonts, rgb, setTextRenderingMode, pushGraphicsState, popGraphicsState, TextRenderingMode } = require('pdf-lib');
const { replacePdfText, standardFontFor, looksNumeric } = require('./pdfText.mts');
const { applyEdit } = require('./officeEdit.mts');
const { analyzePage } = require('./pdfRedaction/pageModel');

const RIGHT = 500;
const LIBERATION = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts', 'LiberationSans-Regular.ttf');

/** An invoice: a heading, a date, two right-aligned amounts and a total, each a piece of its own. */
async function invoice({ embedded = false } = {}) {
    const doc = await PDFDocument.create();
    let font;
    if (embedded) {
        doc.registerFontkit(fontkit);
        font = await doc.embedFont(fs.readFileSync(LIBERATION), { subset: false });
    } else {
        font = await doc.embedFont(StandardFonts.Helvetica);
    }
    const page = doc.addPage([595, 842]);
    const blue = rgb(0.1, 0.2, 0.6);
    const right = (text, y, color) => page.drawText(text, { x: RIGHT - font.widthOfTextAtSize(text, 11), y, size: 11, font, color });
    page.drawRectangle({ x: 40, y: 760, width: 515, height: 40, color: rgb(0.95, 0.95, 0.9) });
    page.drawText('Invoice 2025-0147', { x: 50, y: 775, size: 18, font, color: blue });
    page.drawText('Date: 03-02-2025', { x: 50, y: 700, size: 11, font });
    page.drawText('Consulting', { x: 50, y: 650, size: 11, font });
    right('1.234,00', 650);
    page.drawText('Travel', { x: 50, y: 630, size: 11, font });
    right('266,00', 630);
    page.drawText('Total', { x: 50, y: 600, size: 11, font });
    right('1.500,00', 600, blue);
    return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function textObjects(bytes, n = 1) {
    const doc = await PDFDocument.load(bytes);
    return analyzePage(doc.context, doc.getPage(n - 1).node, new Map(), { detail: true }).objects.filter((o) => o.kind === 'text');
}
const find = (objs, text) => objs.filter((o) => o.text === text);
/** Where the glyphs of a text object start and end on the page (its box also counts leading and trailing adjustments). */
function inked(obj) {
    const glyphs = obj.detail.items.filter((it) => !('kern' in it));
    const m = obj.detail.matrix;
    const last = glyphs[glyphs.length - 1];
    return [m[0] * glyphs[0].x + m[4], m[0] * (last.x + last.adv) + m[4]];
}
const near = (a, b) => Math.abs(a - b) < 0.01;

test('a right-aligned amount in a standard font: the new text keeps the right edge, the rest of the page stays', async () => {
    const before = await invoice();
    const out = await replacePdfText(before, { op: 'replace_text', find: '1.234,00', replace: '12.345,00' }, 1);
    const old = find(await textObjects(before), '1.234,00')[0];
    const objs = await textObjects(out.bytes);
    const now = find(objs, '12.345,00');
    assert.equal(now.length, 1, objs.map((o) => o.text).join('|'));
    assert.ok(near(inked(now[0])[1], RIGHT), `right edge ${inked(now[0])[1]}`);
    assert.ok(inked(now[0])[0] < inked(old)[0] - 3, 'the wider amount grows to the left');
    assert.equal(find(objs, '1.234,00').length, 0, 'the old amount is gone from the file, not covered');
    for (const t of ['Invoice 2025-0147', 'Total', '1.500,00', '266,00']) {
        const [a, b] = [find(await textObjects(before), t)[0], find(objs, t)[0]];
        assert.deepEqual(b.bbox.map(Math.round), a.bbox.map(Math.round), t);
    }
    assert.match(out.summary, /Replaced "1\.234,00" with "12\.345,00" on page 1, in place, right edge kept/);
    assert.deepEqual(out.warnings, []);
    assert.deepEqual(out.after, ['Page 1: "12.345,00"']);
});

test('a total keeps its colour, size and font: only the string of its operator changes', async () => {
    const before = await invoice();
    const out = await replacePdfText(before, { op: 'replace_text', find: '1.500,00', replace: '1.750,00' }, 1);
    const doc = await PDFDocument.load(out.bytes);
    const content = analyzePage(doc.context, doc.getPage(0).node, new Map(), { detail: true });
    const total = content.objects.find((o) => o.text === '1.750,00');
    assert.equal(total.detail.fontName, find(await textObjects(before), '1.500,00')[0].detail.fontName);
    assert.ok(near(inked(total)[1], RIGHT));
    assert.ok(!content.contentBytes.toString('latin1').includes('BfStd'), 'no other font was needed');
});

test('a subset font: characters it draws are written in it, a character it lacks moves the run to Helvetica', async () => {
    const before = await invoice({ embedded: true });
    const own = await replacePdfText(before, { op: 'replace_text', find: '1.500,00', replace: '1.400,00' }, 1);
    const ownObjs = await textObjects(own.bytes);
    assert.equal(find(ownObjs, '1.400,00').length, 1);
    assert.deepEqual(own.warnings, []);
    assert.ok(near(inked(find(ownObjs, '1.400,00')[0])[1], RIGHT));

    const other = await replacePdfText(before, { op: 'replace_text', find: '1.500,00', replace: '1.899,99' }, 1);
    const objs = await textObjects(other.bytes);
    assert.equal(find(objs, '1.899,99').length, 1, objs.map((o) => o.text).join('|'));
    assert.match(other.warnings[0], /Helvetica/);
    assert.ok(near(inked(find(objs, '1.899,99')[0])[1], RIGHT));
    // The piece after the switch is back in the file's own font: the next amount reads as before.
    assert.equal(find(objs, '266,00').length, 1);
});

test('a date keeps its left edge and its label', async () => {
    const before = await invoice({ embedded: true });
    const out = await replacePdfText(before, { op: 'replace_text', find: '03-02-2025', replace: '04-02-2025' }, 1);
    const objs = await textObjects(out.bytes);
    assert.equal(objs.map((o) => o.text).join('').includes('Date: 04-02-2025'), true, objs.map((o) => o.text).join('|'));
    assert.ok(!objs.some((o) => o.text.includes('03-02-2025')));
    const label = (await textObjects(before)).find((o) => o.text.startsWith('Date'));
    assert.ok(near(objs.find((o) => o.text.startsWith('Date')).bbox[0], label.bbox[0]));
});

test('refused: not on the page, more than once, spread over pieces, and much wider', async () => {
    const before = await invoice();
    const refusal = async (op, pattern) => {
        await assert.rejects(replacePdfText(before, { op: 'replace_text', ...op }, 3), (err) => {
            assert.equal(err.i, 3);
            assert.match(err.message, /^Operation 3 \(replace_text\): /);
            assert.match(err.message, pattern);
            return true;
        });
    };
    await refusal({ find: '9.999,00', replace: '1' }, /is not on this PDF as written/);
    await refusal({ find: '00', replace: '11' }, /places hold this text/);
    await refusal({ find: 'Total 1.500,00', replace: 'Total 1.600,00' }, /drawn in separate pieces/);
    await refusal({ find: '266,00', replace: '266,00 excluding VAT and costs' }, /much wider/);
    await refusal({ find: 'Total', replace: 'Total amount due' }, /much wider|run into/);
    await refusal({ find: '1.234,00', replace: 'x\ny' }, /more than one line/);
});

test('every place with all:true', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const y of [700, 600]) doc.addPage([300, 800]).drawText('Valid until 01-03-2025', { x: 40, y, size: 10, font });
    const bytes = Buffer.from(await doc.save());
    await assert.rejects(replacePdfText(bytes, { op: 'replace_text', find: '01-03-2025', replace: '01-04-2025' }, 1), /pages 1, 2/);
    const out = await replacePdfText(bytes, { op: 'replace_text', find: '01-03-2025', replace: '01-04-2025', all: true }, 1);
    assert.match(out.summary, /on pages 1, 2 \(2 places\)/);
    for (const n of [1, 2]) assert.equal(find(await textObjects(out.bytes, n), 'Valid until 01-04-2025').length, 1);
    const one = await replacePdfText(bytes, { op: 'replace_text', find: '01-03-2025', replace: '01-05-2025', page: 2 }, 1);
    assert.equal(find(await textObjects(one.bytes, 1), 'Valid until 01-03-2025').length, 1);
    assert.equal(find(await textObjects(one.bytes, 2), 'Valid until 01-05-2025').length, 1);
});

test('refused: invisible text over a scanned picture (what the page shows is the picture)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([300, 300]);
    const png = await doc.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    page.drawImage(png, { x: 0, y: 0, width: 300, height: 300 });
    page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
    page.drawText('Amount 450,00', { x: 40, y: 150, size: 12, font });
    page.pushOperators(popGraphicsState());
    const bytes = Buffer.from(await doc.save());
    await assert.rejects(replacePdfText(bytes, { op: 'replace_text', find: '450,00', replace: '475,00' }, 1), /invisible text over a scanned picture/);
});

/** A page whose content stream is written by hand, with Helvetica as /F1. */
async function rawPage(content) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([300, 300]);
    const key = page.node.newFontDictionary('F1', font.ref);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content.replaceAll('/F1', `/${key.asString().slice(1)}`))));
    return Buffer.from(await doc.save());
}

test('refused: text with a replacement text for screen readers, and a run that is not one piece', async () => {
    const tagged = await rawPage('/Span <</ActualText (EUR 450)>> BDC BT /F1 12 Tf 40 150 Td (450,00) Tj ET EMC');
    await assert.rejects(replacePdfText(tagged, { op: 'replace_text', find: '450,00', replace: '475,00' }, 1), /ActualText/);
    const split = await rawPage('BT /F1 12 Tf 40 150 Td (45) Tj (0,00) Tj ET');
    await assert.rejects(replacePdfText(split, { op: 'replace_text', find: '450,00', replace: '475,00' }, 1), /separate pieces/);
    const kerned = await rawPage('BT /F1 12 Tf 40 150 Td [(Amount ) -250 (45) 20 (0,00) (!)] TJ ET');
    const out = await replacePdfText(kerned, { op: 'replace_text', find: '450,00', replace: '475,00' }, 1);
    assert.deepEqual(out.after, ['Page 1: "Amount 475,00!"']);
    const [before, now] = [await textObjects(kerned), await textObjects(out.bytes)];
    const bang = (objs) => objs[0].detail.items.filter((it) => it.text === '!')[0].x;
    assert.ok(near(bang(now), bang(before)), 'the text after the run stays where it was');
});

test('office_edit: replace_text on a PDF is the next version, with how the changed text now reads', async () => {
    const out = await applyEdit({ kind: 'pdf', format: 'pdf', name: 'invoice.pdf' }, await invoice(), [{ op: 'set_properties', title: 'Invoice' }, { op: 'replace_text', find: '266,00', replace: '296,00' }], [], {
        runJob: () => { throw new Error('no job'); }, hasHandler: () => false,
        setPdfProperties: require('./pdfMeta.mts').setPdfProperties, removePdfPersonalInfo: require('./pdfMeta.mts').removePdfPersonalInfo,
    });
    assert.equal(out.ok, true, JSON.stringify(out.errors));
    assert.deepEqual(out.applied.map((a) => [a.i, a.op]), [[1, 'set_properties'], [2, 'replace_text']]);
    assert.deepEqual(out.after, ['Page 1: "296,00"']);
    assert.equal(find(await textObjects(out.bytes), '296,00').length, 1);
    assert.equal(out.pdfPages, undefined);
    assert.equal((await PDFDocument.load(out.bytes)).getTitle(), 'Invoice');
    assert.ok(PDFName.of('Contents'));
});

test('the standard font closest to the original, and what reads as a number', () => {
    assert.equal(standardFontFor({ baseFont: 'Calibri-Bold', flags: 32, weight: 0, italicAngle: 0 }), 'Helvetica-Bold');
    assert.equal(standardFontFor({ baseFont: 'TimesNewRomanPS-ItalicMT', flags: 0, weight: 0, italicAngle: -12 }), 'Times-Italic');
    assert.equal(standardFontFor({ baseFont: 'Georgia', flags: 0, weight: 400, italicAngle: 0 }), 'Times-Roman');
    assert.equal(standardFontFor({ baseFont: 'DejaVuSansMono', flags: 1, weight: 0, italicAngle: 0 }), 'Courier');
    assert.equal(standardFontFor({ baseFont: 'OpenSans-SemiboldItalic', flags: 0, weight: 0, italicAngle: 0 }), 'Helvetica-BoldOblique');
    for (const s of ['€ 1.234,00', '1,234.00', '-12%', '03-02-2025', '(450.00)', '$5']) assert.equal(looksNumeric(s), true, s);
    for (const s of ['Total', '3 February 2025', 'INV-2025', '', '...']) assert.equal(looksNumeric(s), false, s);
});
