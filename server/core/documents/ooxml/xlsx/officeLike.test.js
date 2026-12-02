'use strict';
/**
 * core/documents/ooxml/xlsx on what office suites write and generators do not: rich-text
 * and phonetic shared strings, xml:space, mc:Ignorable attributes, an x14 conditional
 * format in extLst, CRLF after the declaration, and a sheet whose elements carry a prefix.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/officeLike.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { openPackage } = require('../package.mts');
const { inspectWorkbook } = require('./inspect.mts');
const { editAndCheck, reopen, fixtures: fx } = require('./xlsx.testkit');

test('inspect reads rich text as its plain text, without phonetic runs, spaces kept', async () => {
    const view = inspectWorkbook(await openPackage(await fx.officeLikeXlsx()), { view: 'cellData', sheet: 'Sheet1' });
    const values = Object.fromEntries(view.rows.flatMap((r) => r.cells.map((c) => [c.address, c.value])));
    assert.deepEqual([values.B1, values.A2, values.A3, values.B4], ['Bold part', 'Kanji', ' spaced ', 30]);
});

test('set and append keep rich text entries, extend the x14 range and leave the rest byte for byte', async () => {
    const before = await fx.officeLikeXlsx();
    const ops = [
        { op: 'set_cells', sheet: 'Sheet1', cells: { C1: 'Bold part', C2: ' spaced ' } },
        { op: 'append_rows', sheet: 'Sheet1', rows: [['Name', 5]], fillDown: true },
    ];
    const { after } = await editAndCheck(before, ops, { expect: { touched: ['xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml', 'xl/workbook.xml'] } });
    const sheet = partText(after, 'xl/worksheets/sheet1.xml');
    assert.ok(sheet.includes('<xm:sqref>B2:B5</xm:sqref>') && sheet.includes('<conditionalFormatting sqref="B2:B5">'));
    assert.ok(sheet.includes('<c r="C2" t="s"><v>3</v></c>'), 'a plain entry with the same text is reused');
    assert.ok(sheet.includes('<c r="C1" t="s"><v>4</v></c>'), 'a rich-text entry is not reused for plain text');
    assert.ok(sheet.includes('<row r="5"><c r="A5" t="s"><v>0</v></c><c r="B5"><v>5</v></c></row>'));
    const sst = partText(after, 'xl/sharedStrings.xml');
    assert.ok(sst.includes('count="9" uniqueCount="5"'));
    assert.ok(sst.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'));
    const { sheetjs } = await reopen(after, { sheetjsOnly: true });
    assert.equal(sheetjs.Sheets.Sheet1.C1.v, 'Bold part');
    assert.equal(sheetjs.Sheets.Sheet1.B1.v, 'Bold part');
});

test('a sheet with prefixed elements gets prefixed cells and rows', async () => {
    const before = await fx.officeLikeXlsx();
    const { after } = await editAndCheck(before, [{ op: 'set_cells', sheet: 'Prefixed', cells: { B1: 2, A3: 'x' } }]);
    const sheet = partText(after, 'xl/worksheets/sheet2.xml');
    assert.ok(sheet.includes('<x:c r="B1"><x:v>2</x:v></x:c></x:row><x:row r="3"><x:c r="A3" t="s"><x:v>4</x:v></x:c></x:row></x:sheetData>'));
    const { sheetjs } = await reopen(after, { sheetjsOnly: true });
    assert.equal(sheetjs.Sheets.Prefixed.B1.v, 2);
});

test('format a range in a styles part with mc:Ignorable attributes', async () => {
    const before = await fx.officeLikeXlsx();
    const { after } = await editAndCheck(before, [{ op: 'format_range', sheet: 'Sheet1', range: 'B2:B3', italic: true, fontColor: '#1F4E78' }]);
    const styles = partText(after, 'xl/styles.xml');
    assert.ok(styles.includes('<fonts count="3" x14ac:knownFonts="1">'));
    assert.ok(styles.includes('<font><i/><sz val="11"/><color rgb="FF1F4E78"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts>'));
    const pkg = await openPackage(after);
    const cell = inspectWorkbook(pkg, { view: 'cellData', sheet: 'Sheet1', range: 'B2' }).rows[0].cells[0];
    const format = inspectWorkbook(pkg, { view: 'styles' }).cellFormats[cell.style];
    assert.deepEqual(format.font, { italic: true, size: 11, color: '#1F4E78', name: 'Calibri' });
    const { sheetjs } = await reopen(after, { sheetjsOnly: true });
    assert.equal(sheetjs.Sheets.Sheet1.B2.v, 10);
});
