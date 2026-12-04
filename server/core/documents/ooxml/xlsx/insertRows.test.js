'use strict';
/**
 * core/documents/ooxml/xlsx insert_rows: rows in the middle of a sheet, everything below moved
 * down, and every place that names those rows moved with them: formulas on every sheet, shared
 * formulas, merged cells, defined names, conditional formats, tables, picture anchors. The new
 * rows look like the row above; a totals row keeps its own format and bold.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/insertRows.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen } = require('./xlsx.testkit');

const { STAFF, SUMMARY, ORDERS, TABLE, MONEY, staffWorkbook, threeDWorkbook, arrayWorkbook, cellXml } = require('./rowEdit.testkit');

test('a row above the totals row: the totals keep their format and bold, the new row looks like the row above', async () => {
    const before = await staffWorkbook();
    const op = { op: 'insert_rows', sheet: 'Staff', before: 6, extendRanges: true };
    const { after, result } = await editAndCheck(before, [op]);
    assert.match(result.applied[0].summary, /before row 6/);
    const staff = partText(after, STAFF);
    assert.ok(cellXml(staff, 'B7').includes('<f>SUM(B2:B6)</f>'), cellXml(staff, 'B7'));
    assert.ok(cellXml(staff, 'C7').includes('<f>SUM(C2:C6)</f>'));
    assert.ok(cellXml(staff, 'B8').includes('<f>AVERAGE(B2:B6)</f>'));
    assert.ok(staff.includes('<mergeCell ref="A10:C10"/>'), 'the merge below moved');
    assert.ok(staff.includes('<mergeCell ref="D2:D5"/>'), 'a merge is never extended');
    assert.ok(staff.includes('sqref="B2:B6"'), 'the conditional format over the block grew');
    const book = partText(after, 'xl/workbook.xml');
    assert.ok(book.includes('Staff!$B$7</definedName>'), book);
    assert.ok(book.includes("'Staff'!$A1:$E8</definedName>"), 'print area');
    const summary = partText(after, SUMMARY);
    assert.ok(summary.includes('<f>Staff!B7</f>') && summary.includes('<f>SUM(Staff!B2:B6)</f>') && summary.includes('<f>Staff!B3</f>'), summary);
    const { exceljs } = await reopen(after);
    const ws = exceljs.getWorksheet('Staff');
    assert.equal(ws.getCell('A7').value, 'Total');
    assert.equal(ws.getCell('B7').font?.bold, true, 'the totals stay bold');
    assert.equal(ws.getCell('B7').numFmt, MONEY);
    assert.equal(ws.getCell('B8').font?.bold, true, 'the average stays bold');
    assert.equal(ws.getCell('B8').numFmt, '0.0');
    assert.equal(ws.getCell('B6').value, null, 'the new row is empty');
    assert.equal(ws.getCell('B6').numFmt, MONEY, 'the new row has the format of the row above');
    assert.notEqual(ws.getCell('B6').font?.bold, true, 'and not the bold of the totals');
});

test('rows inside a block: ranges that span the new rows grow, shared formulas and merges follow', async () => {
    const before = await staffWorkbook();
    const { after, result } = await editAndCheck(before, [{ op: 'insert_rows', sheet: 'Staff', before: 4, count: 2 }]);
    assert.deepEqual(result.warnings, []);
    const staff = partText(after, STAFF);
    assert.ok(cellXml(staff, 'B8').includes('<f>SUM(B2:B7)</f>'), cellXml(staff, 'B8'));
    assert.ok(staff.includes('<mergeCell ref="D2:D7"/>'), 'the merge across the new rows grew');
    assert.ok(staff.includes('<mergeCell ref="A11:C11"/>'));
    assert.ok(staff.includes('sqref="B2:B7"'));
    assert.match(staff, /<dimension ref="A1:E11"\/>/);
    assert.match(cellXml(staff, 'E2'), /t="shared" ref="E2:E7"/, 'the shared group spans the moved cells');
    assert.match(cellXml(staff, 'E6'), /t="shared"/);
    assert.equal(cellXml(staff, 'E4'), '', 'no formula in a new row');
    assert.ok(partText(after, SUMMARY).includes('<f>Staff!B8</f>'));
    const { sheetjs } = await reopen(after);
    const s = sheetjs.Sheets.Staff;
    assert.equal(s.A6.v, 'Cas');
    assert.equal(s.A7.v, 'Dee');
    assert.equal(s.E7.f, 'B7/C7', 'the shared formula reads its own row');
});

test('a shared formula that would read the wrong row after the insert is written out cell by cell', async () => {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    for (let r = 1; r <= 6; r += 1) ws.getCell(`A${r}`).value = r;
    ws.getCell('B1').value = { formula: 'A2', result: 2 };
    for (let r = 2; r <= 5; r += 1) ws.getCell(`B${r}`).value = { sharedFormula: 'B1', result: r + 1 };
    const before = Buffer.from(await wb.xlsx.writeBuffer());
    const { after } = await editAndCheck(before, [{ op: 'insert_rows', sheet: 'Data', before: 3 }]);
    const sheet = partText(after, STAFF);
    assert.ok(!sheet.includes('t="shared"'), sheet);
    assert.ok(cellXml(sheet, 'B1').includes('<f>A2</f>'));
    assert.ok(cellXml(sheet, 'B2').includes('<f>A4</f>'), 'B2 read A3, which moved to A4');
    assert.ok(cellXml(sheet, 'B4').includes('<f>A5</f>'), 'B3 moved to B4 and still reads the row below it');
});

test('rows inside a table: the table and its filter grow; a picture below moves with its rows', async () => {
    const before = await staffWorkbook({ image: true });
    const { after } = await editAndCheck(before, [
        { op: 'insert_rows', sheet: 'Orders', after: 2 },
        { op: 'insert_rows', sheet: 'Staff', before: 2, count: 3 },
    ]);
    const table = partText(after, TABLE);
    assert.match(table, /<table [^>]*ref="A1:B5"/);
    assert.match(table, /<autoFilter ref="A1:B5"/);
    assert.ok(partText(after, ORDERS).includes('<c r="A4" t="s">'), 'Ink moved to row 4');
    const drawing = partText(after, 'xl/drawings/drawing1.xml');
    assert.match(drawing, /<xdr:from><xdr:col>6<\/xdr:col><xdr:colOff>0<\/xdr:colOff><xdr:row>10<\/xdr:row>/, drawing);
});

test('without extendRanges a total that ends just above the new rows is named in a warning', async () => {
    const before = await staffWorkbook();
    const { after, result } = await editAndCheck(before, [{ op: 'insert_rows', sheet: 'Staff', before: 6 }]);
    assert.ok(cellXml(partText(after, STAFF), 'B7').includes('<f>SUM(B2:B5)</f>'), 'as in Excel, the range stays');
    assert.ok(result.warnings.some((w) => w.includes('ends on row 5') && w.includes('SUM(B2:B5)')), JSON.stringify(result.warnings));
});

test('refused, nothing changed: a note below, a protected sheet, a 3D reference, a cut array formula, bad arguments', async () => {
    const plain = await staffWorkbook();
    const cases = [
        [await staffWorkbook({ note: true }), { op: 'insert_rows', sheet: 'Staff', before: 6 }, 'note or comment at A8'],
        [await staffWorkbook({ protect: true }), { op: 'insert_rows', sheet: 'Staff', before: 6 }, 'protected'],
        [plain, { op: 'insert_rows', sheet: 'Staff', before: 0 }, 'row numbers'],
        [plain, { op: 'insert_rows', sheet: 'Staff', before: 3, after: 2 }, 'either "before"'],
        [plain, { op: 'insert_rows', sheet: 'Staff', before: 3, count: 0 }, '"count"'],
    ];
    cases.push([await threeDWorkbook(), { op: 'insert_rows', sheet: 'Feb', before: 2 }, 'across several sheets']);
    cases.push([await arrayWorkbook(), { op: 'insert_rows', sheet: 'Data', before: 3 }, 'array formula in B1:B4']);
    for (const [buffer, op, words] of cases) {
        const refused = await editRefused(buffer, [op]);
        assert.ok(refused.message.includes(words), `${JSON.stringify(op)}: ${refused.message}`);
    }
});

test('chart series that read the moved rows follow them', async () => {
    const { fixtures: fx } = require('./xlsx.testkit');
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'insert_rows', sheet: 'Hours', before: 3 }]);
    const chart = partText(after, 'xl/charts/chart1.xml');
    assert.ok(chart.includes("<c:f>'Hours'!$A$2:$A$5</c:f>") && chart.includes("<c:f>'Hours'!$D$2:$D$5</c:f>"), chart.match(/<c:f>[^<]*<\/c:f>/g).join(' '));
});
