'use strict';
/**
 * The versions office_edit stores load in a real office suite and read as expected
 * (integrations/officeFileTools.mts). OPT-IN: runs only with OOXML_OFFICE_SUITE_TEST=1 and
 * LibreOffice or Collabora Office on this machine (testUtils/officeSuite.js); otherwise skipped.
 *
 * Each file goes through the tool as the chat calls it (a kept upload, office_edit, the stored
 * version), then the suite opens the stored bytes and converts them: a load error writes no output.
 *
 * Run: cd server && OOXML_OFFICE_SUITE_TEST=1 node --test integrations/officeFileTools.officeSuite.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../testUtils/ooxmlFixtures');
const M = require('../testUtils/ooxmlMetaFixtures');
const X = require('../testUtils/ooxmlXlsxFixtures');
const { officeKit } = require('../testUtils/officeToolKit');
const { officeSuite } = require('../testUtils/officeSuite');
const { extractPptxText } = require('../core/documents/pptxExtractor');

const { skip, convert } = officeSuite(test);

/** The stored version of one office_edit call on a kept upload. @param {string} name @param {Buffer} bytes @param {Record<string, unknown>} args */
async function storedVersion(name, bytes, args) {
    const kit = officeKit();
    const upload = kit.upload(name, bytes);
    const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
    const out = /** @type {any} */ (await kit.edit(turn, { file: { name }, ...args }));
    assert.equal(out.error, undefined, out.error);
    return kit.bytesOf(out.file);
}

const textOf = (/** @type {Buffer} */ buffer) => {
    const out = convert(buffer, 'doc.docx', 'txt:Text (encoded):UTF8');
    assert.ok(out, 'the suite could not load the document');
    return out.toString('utf8');
};

test('a Word version (text and properties changed) loads and reads with the change', { skip, timeout: 600_000 }, async () => {
    const saved = convert(await F.richDocx(), 'rich.docx', 'docx:MS Word 2007 XML');
    assert.ok(saved);
    const v2 = await storedVersion('rich.docx', saved, { operations: [
        { op: 'replace_text', find: 'Closing paragraph', replace: 'Closing words' },
        { op: 'set_properties', title: 'Annual report' },
    ] });
    const text = textOf(v2);
    assert.ok(text.includes('Closing words'));
    assert.ok(!text.includes('Closing paragraph'));
});

test('a signed Word file changed with the acknowledgement loads without its signature', { skip, timeout: 600_000 }, async () => {
    const v2 = await storedVersion('signed.docx', await F.withSignature(await F.richDocx()), {
        operations: [{ op: 'replace_text', find: 'Introduction', replace: 'Opening' }], acknowledge: ['signature_removed'],
    });
    assert.ok(textOf(v2).includes('Opening'));
});

test('a PowerPoint version (shape text and notes) loads and the suite saves it with the change', { skip, timeout: 600_000 }, async () => {
    const v2 = await storedVersion('deck.pptx', await F.richPptx(), { operations: [
        { op: 'replace_text', find: 'quarterly', replace: 'yearly' },
        { op: 'set_notes', slide: 1, text: 'New notes' },
    ] });
    const again = convert(v2, 'deck.pptx', 'pptx:Impress MS PowerPoint 2007 XML');
    assert.ok(again, 'the suite could not load the presentation');
    const { text } = await extractPptxText(again);
    assert.match(text, /Acme yearly review/);
    assert.match(text, /New notes/);
});

test('an Excel version without personal information loads', { skip, timeout: 600_000 }, async () => {
    const v2 = await storedVersion('people.xlsx', await M.xlsxWithPeople(), { operations: [{ op: 'remove_personal_info' }, { op: 'set_properties', title: 'Budget' }] });
    assert.ok(convert(v2, 'people.xlsx', 'csv'), 'the suite could not load the workbook');
});

test('an Excel version (a cell, a margin column, a bold header) loads and the suite calculates the new column', { skip, timeout: 600_000 }, async () => {
    const v2 = await storedVersion('sales.xlsx', await X.exceljsWorkbookXlsx(), { operations: [
        { op: 'set_cells', sheet: 'Sales', cells: { C2: 5 } },
        { op: 'append_column', sheet: 'Sales', header: 'Margin', formula: '=C2*D2*0.2', numberFormat: '0.00' },
        { op: 'format_range', sheet: 'Sales', range: 'A1:E1', bold: true },
    ] });
    const csv = convert(v2, 'sales.xlsx', 'csv');
    assert.ok(csv, 'the suite could not load the workbook');
    const lines = csv.toString('utf8').split('\n');
    assert.match(lines[0], /^Item,Region,Qty,Price,Margin/);
    assert.match(lines[1], /^Pens,North,5,1\.5,1\.5,,17/, "the margin and the table total (5 + 2 + 10) are calculated on open");
});
