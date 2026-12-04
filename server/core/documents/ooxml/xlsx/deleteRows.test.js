'use strict';
/**
 * core/documents/ooxml/xlsx delete_rows: rows deleted from the middle of a sheet, everything below
 * moved up, and every place that names those rows moved with them: formulas on every sheet
 * (ranges shrink, a reference to a deleted cell becomes #REF!), shared formulas, merged cells,
 * defined names, conditional formats, tables, picture anchors, chart series. What lay wholly in
 * the deleted rows goes with them.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/deleteRows.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');
const { STAFF, SUMMARY, ORDERS, TABLE, MONEY, staffWorkbook, threeDWorkbook, arrayWorkbook, cellXml } = require('./rowEdit.testkit');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');

test('one row from a block: ranges over it shrink, the rows below move up, a reference to it becomes #REF!', async () => {
    const before = await staffWorkbook();
    const { after, result } = await editAndCheck(before, [{ op: 'delete_rows', sheet: 'Staff', from: 3 }]);
    assert.match(result.applied[0].summary, /Deleted row 3 on "Staff"/);
    const staff = partText(after, STAFF);
    assert.ok(cellXml(staff, 'B5').includes('<f>SUM(B2:B4)</f>'), cellXml(staff, 'B5'));
    assert.ok(cellXml(staff, 'B6').includes('<f>AVERAGE(B2:B4)</f>'));
    assert.ok(staff.includes('<mergeCell ref="D2:D4"/>'), 'the merge over the deleted row shrank');
    assert.ok(staff.includes('<mergeCell ref="A8:C8"/>'), 'the merge below moved up');
    assert.ok(staff.includes('sqref="B2:B4"'), 'the conditional format shrank');
    assert.match(staff, /<dimension ref="A1:E8"\/>/);
    assert.match(cellXml(staff, 'E2'), /t="shared" ref="E2:E4"/, 'the shared group stays, one row shorter');
    const book = partText(after, 'xl/workbook.xml');
    assert.ok(book.includes('Staff!$B$5</definedName>'), book);
    assert.ok(book.includes("'Staff'!$A1:$E6</definedName>"), 'print area');
    const summary = partText(after, SUMMARY);
    assert.ok(summary.includes('<f>Staff!B5</f>') && summary.includes('<f>SUM(Staff!B2:B4)</f>'), summary);
    assert.ok(summary.includes('<f>Staff!#REF!</f>'), 'Bob\'s salary is gone: #REF!, as in Excel');
    assert.ok(result.warnings.some((w) => w.includes('#REF!') && w.includes('Staff!B3')), JSON.stringify(result.warnings));
    const { exceljs, sheetjs } = await reopen(after);
    const ws = exceljs.getWorksheet('Staff');
    assert.equal(ws.getCell('A3').value, 'Cas');
    assert.equal(ws.getCell('A5').value, 'Total');
    assert.equal(ws.getCell('B5').font?.bold, true, 'the totals keep their bold');
    assert.equal(ws.getCell('B5').numFmt, MONEY);
    assert.equal(sheetjs.Sheets.Staff.E4.f, 'B4/C4', 'the shared formula reads its own row');
});

test('a shared formula whose first cell is deleted is written out cell by cell', async () => {
    const before = await staffWorkbook();
    const { after } = await editAndCheck(before, [{ op: 'delete_rows', sheet: 'Staff', from: 2 }]);
    const staff = partText(after, STAFF);
    assert.ok(!staff.includes('t="shared"'), staff);
    assert.ok(cellXml(staff, 'E2').includes('<f>B2/C2</f>'), cellXml(staff, 'E2'));
    assert.ok(cellXml(staff, 'E4').includes('<f>B4/C4</f>'));
    assert.ok(staff.includes('<mergeCell ref="D2:D4"/>'), 'a merge losing its first row keeps the rest');
});

test('what lies wholly in the deleted rows goes: a merge, a conditional format; a total of only those rows reads #REF!', async () => {
    const before = await staffWorkbook();
    const { after } = await editAndCheck(before, [{ op: 'delete_rows', sheet: 'Staff', from: 2, count: 4 }]);
    const staff = partText(after, STAFF);
    assert.ok(!staff.includes('<conditionalFormatting'), 'the conditional format over the deleted rows is gone');
    assert.match(staff, /<mergeCells count="1"><mergeCell ref="A5:C5"\/><\/mergeCells>/);
    assert.ok(cellXml(staff, 'B2').includes('<f>SUM(#REF!)</f>'), cellXml(staff, 'B2'));
    assert.equal(cellXml(staff, 'A6'), '', 'nothing left below the moved rows');
    const { sheetjs } = await reopen(after, { sheetjsOnly: true });
    assert.equal(sheetjs.Sheets.Staff.A2.v, 'Total');
    assert.equal(sheetjs.Sheets.Staff.A5.v, 'Notes');
});

test('a row of a table: the table and its filter shrink; a picture below moves up with its rows', async () => {
    const before = await staffWorkbook({ image: true });
    const { after } = await editAndCheck(before, [
        { op: 'delete_rows', sheet: 'Orders', from: 3 },
        { op: 'delete_rows', sheet: 'Staff', from: 2, count: 2 },
    ]);
    const table = partText(after, TABLE);
    assert.match(table, /<table [^>]*ref="A1:B3"/);
    assert.match(table, /<autoFilter ref="A1:B3"/);
    assert.ok(partText(after, ORDERS).includes('<c r="A3" t="s">'), 'Tape moved up to row 3');
    const drawing = partText(after, 'xl/drawings/drawing1.xml');
    assert.match(drawing, /<xdr:from><xdr:col>6<\/xdr:col><xdr:colOff>0<\/xdr:colOff><xdr:row>5<\/xdr:row>/, drawing);
});

test('chart series that read the deleted rows shrink', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'delete_rows', sheet: 'Hours', from: 3 }]);
    const chart = partText(after, 'xl/charts/chart1.xml');
    assert.ok(chart.includes("<c:f>'Hours'!$A$2:$A$3</c:f>") && chart.includes("<c:f>'Hours'!$D$2:$D$3</c:f>"), chart.match(/<c:f>[^<]*<\/c:f>/g).join(' '));
});

test('refused, nothing changed: a note below, a protected sheet, a table\'s header or every row, a 3D reference, a cut array formula, bad arguments', async () => {
    const plain = await staffWorkbook();
    const cases = [
        [await staffWorkbook({ note: true }), { op: 'delete_rows', sheet: 'Staff', from: 6 }, 'note or comment at A8'],
        [await staffWorkbook({ protect: true }), { op: 'delete_rows', sheet: 'Staff', from: 6 }, 'protected against deleting rows'],
        [plain, { op: 'delete_rows', sheet: 'Orders', from: 1 }, 'header row of the table'],
        [plain, { op: 'delete_rows', sheet: 'Orders', from: 2, count: 3 }, 'every data row of the table'],
        [plain, { op: 'delete_rows', sheet: 'Orders', from: 1, count: 4 }, 'lies wholly in the rows to delete'],
        [plain, { op: 'delete_rows', sheet: 'Staff' }, 'needs "from"'],
        [plain, { op: 'delete_rows', sheet: 'Staff', from: 0 }, 'row number'],
        [plain, { op: 'delete_rows', sheet: 'Staff', from: 3, count: 0 }, '"count"'],
    ];
    cases.push([await threeDWorkbook(), { op: 'delete_rows', sheet: 'Feb', from: 2 }, 'rows cannot be deleted there safely']);
    cases.push([await arrayWorkbook(), { op: 'delete_rows', sheet: 'Data', from: 3 }, 'array formula in B1:B4']);
    for (const [buffer, op, words] of cases) {
        const refused = await editRefused(buffer, [op]);
        assert.ok(refused.message.includes(words), `${JSON.stringify(op)}: ${refused.message}`);
    }
});

test('a data validation wholly in the deleted rows goes; the list keeps its count; one over them shrinks', async () => {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 8; r += 1) ws.getCell(`A${r}`).value = r;
    const list = { type: 'list', allowBlank: true, formulae: ['"yes,no"'] };
    for (const ref of ['B3', 'B4', 'B5']) ws.getCell(ref).dataValidation = list;
    ws.getCell('C2').dataValidation = { type: 'whole', operator: 'greaterThan', formulae: [0] };
    ws.getCell('C7').dataValidation = { type: 'whole', operator: 'greaterThan', formulae: [0] };
    const before = Buffer.from(await wb.xlsx.writeBuffer());
    const { after } = await editAndCheck(before, [{ op: 'delete_rows', sheet: 'Data', from: 3, count: 3 }]);
    const sheet = partText(after, STAFF);
    const validations = sheet.match(/<dataValidations[^>]*>.*<\/dataValidations>/)?.[0] ?? '';
    assert.ok(!validations.includes('type="list"'), validations);
    assert.match(validations, /^<dataValidations count="2">/, validations);
    assert.ok(validations.includes('sqref="C2"') && validations.includes('sqref="C4"'), validations);
});
