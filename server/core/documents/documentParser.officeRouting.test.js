// @typecheck strict
/**
 * Office files that are not plain .docx/.pptx/.xlsx reach the model as their text,
 * never as the raw bytes of the zip (core/documents/documentParser.js):
 *   - macro-enabled .xlsm / .docm / .pptm with their own MIME types
 *   - OpenDocument .odt / .odp
 *   - any other Office container answers with a bracketed note, not "PK…"
 * and a workbook's hidden sheets, rows and columns are labelled hidden.
 *
 * Run: cd server && node --test core/documents/documentParser.officeRouting.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const F = require('../../testUtils/ooxmlFixtures');
const M = require('../../testUtils/ooxmlMetaFixtures');
const { parseInProcess } = require('./documentParser');

const NOT_RAW = (/** @type {string} */ out) => assert.ok(!out.startsWith('PK'), `raw zip bytes came back: ${JSON.stringify(out.slice(0, 40))}`);

/** @param {string} mime @param {string} body */
async function odf(mime, body) {
    const zip = new JSZip();
    zip.file('mimetype', mime, { compression: 'STORE' });
    zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"><office:body>${body}</office:body></office:document-content>`);
    return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
}

test('a macro-enabled workbook with its own MIME type is read as a workbook', async () => {
    const xlsm = await F.withMacros(await F.exceljsXlsx(), 'xlsx');
    const out = await parseInProcess(xlsm, 'application/vnd.ms-excel.sheet.macroEnabled.12', 'budget.xlsm');
    NOT_RAW(out);
    assert.match(out, /\|/);
});

test('a macro-enabled Word document is read as a Word document', async () => {
    const docm = await F.withMacros(await F.docxLibraryDocx(), 'docx');
    const out = await parseInProcess(docm, 'application/vnd.ms-word.document.macroEnabled.12', 'letter.docm');
    NOT_RAW(out);
    assert.ok(out.trim().length > 0);
});

test('a macro-enabled presentation is read slide by slide', async () => {
    const pptm = await F.withMacros(await F.pptxgenjsPptx(), 'pptx');
    const out = await parseInProcess(pptm, 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', 'deck.pptm');
    NOT_RAW(out);
    assert.match(out, /## Slide 1/);
});

test('an OpenDocument text is read as headings, paragraphs and table rows', async () => {
    const odt = await odf('application/vnd.oasis.opendocument.text',
        '<office:text><text:h text:outline-level="1">Offer</text:h><text:p>Price per<text:s/>unit<text:line-break/>second line</text:p>'
        + '<office:annotation><text:p>a comment</text:p></office:annotation>'
        + '<table:table><table:table-row><table:table-cell><text:p>Item</text:p></table:table-cell><table:table-cell><text:p>42</text:p></table:table-cell></table:table-row></table:table></office:text>');
    const out = await parseInProcess(odt, 'application/vnd.oasis.opendocument.text', 'offer.odt');
    NOT_RAW(out);
    assert.match(out, /## Offer/);
    assert.match(out, /Price per unit\nsecond line/);
    assert.match(out, /\| Item \| 42 \|/);
    assert.doesNotMatch(out, /a comment/);
});

test('an OpenDocument presentation is read slide by slide', async () => {
    const odp = await odf('application/vnd.oasis.opendocument.presentation',
        '<office:presentation><draw:page draw:name="Intro"><draw:frame><draw:text-box><text:p>Welcome</text:p></draw:text-box></draw:frame></draw:page>'
        + '<draw:page draw:name="page2"><draw:frame><draw:text-box><text:p>Second</text:p></draw:text-box></draw:frame></draw:page></office:presentation>');
    const out = await parseInProcess(odp, 'application/vnd.oasis.opendocument.presentation', 'talk.odp');
    NOT_RAW(out);
    assert.match(out, /## Slide 1: Intro\n\nWelcome/);
    assert.match(out, /## Slide 2\n\nSecond/);
});

test('another Office container comes back as a note, never as its bytes', async () => {
    const odg = await odf('application/vnd.oasis.opendocument.graphics', '<office:drawing/>');
    const out = await parseInProcess(odg, 'application/vnd.oasis.opendocument.graphics', 'plan.odg');
    NOT_RAW(out);
    assert.match(out, /^\[Document: plan\.odg/);
    const doc = await parseInProcess(F.cfbContainer(), 'application/msword', 'old.doc');
    assert.match(doc, /^\[Document: old\.doc/);
});

test('hidden sheets, rows and columns are labelled hidden in the workbook text', async () => {
    const out = await parseInProcess(await M.xlsxWithFlags(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'flags.xlsx');
    assert.match(out, /### Sheet: Deep \(very hidden\)/);
    assert.match(out, /### Sheet: Open\n/);
    assert.match(out, /Hidden rows in this sheet: 2\./);
    assert.match(out, /Hidden columns in this sheet: C\./);
});
