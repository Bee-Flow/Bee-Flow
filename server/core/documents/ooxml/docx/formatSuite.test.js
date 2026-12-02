'use strict';
/**
 * Word formatting and pictures checked against a real office suite, run headless
 * (testUtils/officeSuite.js). OPT-IN: runs only with OOXML_OFFICE_SUITE_TEST=1 and a suite on this
 * machine (OFFICE_TEST_SOFFICE names one); otherwise every test is skipped.
 *
 * Each acceptance result must load in the suite, read the same text as the file before the edit
 * (plus nothing but the pictures), and keep its page count within one page.
 *
 * Run: cd server && OOXML_OFFICE_SUITE_TEST=1 node --test core/documents/ooxml/docx/formatSuite.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { applyDocxEdit } = require('./edit.mts');
const { inspectDocx } = require('./inspect.mts');
const D = require('../../../../testUtils/ooxmlDocxFixtures');
const F = require('../../../../testUtils/ooxmlFixtures');
const { officeSuite } = require('../../../../testUtils/officeSuite');

const { skip, convert } = officeSuite(test);

const text = (buffer) => {
    const out = convert(buffer, 'doc.docx', 'txt:Text (encoded):UTF8');
    assert.ok(out, 'the suite could not load the document');
    return out.toString('utf8').split('\r\n').join('\n').trim();
};

/**
 * The visible words of the suite's HTML export, for documents whose plain-text export does not
 * finish (the long fixture): the body only, tags dropped, whitespace collapsed.
 */
const htmlText = (buffer) => {
    const out = convert(buffer, 'doc.docx', 'html');
    assert.ok(out, 'the suite could not load the document');
    const html = out.toString('utf8');
    const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>'));
    let words = '';
    let inTag = false;
    for (const ch of body) {
        if (ch === '<') inTag = true;
        else if (ch === '>') { inTag = false; words += ' '; } else if (!inTag) words += ch;
    }
    return words.split('\n').join(' ').split('\t').join(' ').split(' ').filter(Boolean).join(' ');
};

/** Pages of the suite's PDF of the document (each page object is "/Type /Page" or "/Type/Page"). */
const pages = (buffer) => {
    const pdf = convert(buffer, 'doc.docx', 'pdf');
    assert.ok(pdf, 'the suite could not load the document');
    const body = pdf.toString('latin1');
    return body.split('/Type /Page').length + body.split('/Type/Page').length - 2 - (body.split('/Type /Pages').length + body.split('/Type/Pages').length - 2);
};

async function edit(buffer, operations) {
    const pkg = await openPackage(buffer);
    const outcome = applyDocxEdit(pkg, { operations });
    assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
    return pkg.toBuffer();
}

const TIDY = [
    { op: 'set_style', style: 'Normal', font: 'Calibri', size: 11, spaceAfter: 8, lineSpacing: 1.15 },
    { op: 'set_style', style: 'Heading 1', font: 'Calibri Light', size: 16, color: 'accent1', spaceBefore: 12, keepWithNext: true },
    { op: 'set_style', style: 'Heading 2', size: 13, bold: true, color: 'accent1', keepWithNext: true },
    { op: 'clear_direct_formatting', match: { all: true } },
    { op: 'set_table_style', tables: 'all', style: 'Grid Table 4 Accent 1' },
    { op: 'set_page_setup', size: 'A4', margins: 2.5 },
];

for (const [name, make, read] of [['messy document', () => D.messyDocx(), text], ['30-page document', () => D.longDocx(30), htmlText]]) {
    test(`tidy up (${name}): the suite loads the result, reads the same text, and the page count moves by at most one`, { skip, timeout: 600_000 }, async () => {
        const before = await make();
        const after = await edit(before, TIDY);
        assert.equal(read(after), read(before));
        assert.ok(Math.abs(pages(after) - pages(before)) <= 1, `pages ${pages(before)} -> ${pages(after)}`);
    });
}

test('tidy up a suite-saved document (rsids, its own styles): loads, same text', { skip, timeout: 600_000 }, async () => {
    const real = convert(await D.messyDocx(), 'messy.docx', 'docx:MS Word 2007 XML');
    assert.ok(real, 'the suite could not save the generated document');
    const after = await edit(real, TIDY);
    assert.equal(text(after), text(real));
    assert.ok(Math.abs(pages(after) - pages(real)) <= 1);
});

test('pictures: logo in the header, a picture after the second heading, a replaced picture, a new header; every result loads', { skip, timeout: 600_000 }, async () => {
    const messy = await D.messyDocx();
    const logo = await D.pngOf(300, 100, 'logo.png');
    const second = inspectDocx(await openPackage(messy), { view: 'overview' }).headings[1].id;
    const withPictures = await edit(messy, [
        { op: 'insert_picture', header: true, image: logo, width: 4, align: 'right' },
        { op: 'insert_picture', after: `p:${second}`, image: logo },
    ]);
    assert.equal(text(withPictures).split('\n').filter((l) => l.trim()).join('\n'), text(messy).split('\n').filter((l) => l.trim()).join('\n'));
    assert.ok(Math.abs(pages(withPictures) - pages(messy)) <= 1);
    const rich = await F.richDocx();
    const replaced = await edit(rich, [{ op: 'replace_picture', picture: '1', image: await D.pngOf(400, 200, 'wide.png') }]);
    assert.equal(text(replaced), text(rich));
    const plain = await D.noHeaderDocx();
    const headed = await edit(plain, [{ op: 'insert_picture', header: true, image: logo }]);
    assert.equal(text(headed).split('\n').filter((l) => l.trim()).join('\n'), text(plain).split('\n').filter((l) => l.trim()).join('\n'));
    const roundTrip = convert(headed, 'headed.docx', 'docx:MS Word 2007 XML');
    assert.ok(roundTrip, 'the suite saves the document with its new header');
    const overview = inspectDocx(await openPackage(roundTrip), { view: 'styles' }).text;
    assert.match(overview, /pictures: picture \d+ .* in p:header\d+:p1@/, overview);
});
