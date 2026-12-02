'use strict';
/**
 * core/documents/ooxml/xlsx append_rows and append_column: rows below the data or a table
 * in the format of the row above, formulas filled down, and the table, autoFilter,
 * conditional formats, validations and print area extended; a column on the right with
 * its header, formulas, width and table column.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/append.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck, editRefused, reopen, fixtures: fx } = require('./xlsx.testkit');

const SHEET1 = 'xl/worksheets/sheet1.xml';
const TABLE = 'xl/tables/table1.xml';

/** A sheet whose filter, print area, validation and conditional format all end at the last row (4). */
async function rangesWorkbook() {
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Costs');
    ws.addRow(['Hours', 'Rate', 'Cost']);
    for (const [h, r] of [[2, 10], [3, 20], [4, 30]]) {
        const row = ws.addRow([h, r]);
        row.getCell(3).value = { formula: `A${row.number}*B${row.number}` };
        row.getCell(3).numFmt = '0.00';
        row.getCell(2).font = { italic: true };
    }
    ws.autoFilter = 'A1:C4';
    ws.pageSetup.printArea = 'A1:C4';
    ws.addConditionalFormatting({ ref: 'C2:C4', rules: [{ type: 'cellIs', operator: 'greaterThan', priority: 1, formulae: [50], style: { font: { bold: true } } }] });
    ws.getCell('B2').dataValidation = { type: 'whole', operator: 'between', formulae: [0, 100] };
    ws.getCell('B3').dataValidation = { type: 'whole', operator: 'between', formulae: [0, 100] };
    ws.getCell('B4').dataValidation = { type: 'whole', operator: 'between', formulae: [0, 100] };
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('append rows below the data: formats copied, formulas filled down, ranges at the last row extended', async () => {
    const before = await rangesWorkbook();
    const op = { op: 'append_rows', sheet: 'Costs', rows: [[5, 40], { Hours: 6, rate: 50 }], fillDown: true };
    const { after, result } = await editAndCheck(before, [op]);
    assert.match(result.applied[0].summary, /rows 5 to 6/);
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<autoFilter ref="A1:C6"/>'), 'autoFilter');
    assert.ok(sheet.includes('sqref="C2:C6"'), 'conditional format');
    assert.ok(sheet.includes('<f>A6*B6</f>'));
    assert.ok(partText(after, 'xl/workbook.xml').includes("'Costs'!$A1:$C6</definedName>"), 'print area');
    const { exceljs } = await reopen(after);
    const ws = exceljs.getWorksheet('Costs');
    assert.deepEqual(ws.getCell('C5').value, { formula: 'A5*B5', result: 200 }, 'the computed result stored with it');
    assert.equal(ws.getCell('C6').numFmt, '0.00');
    assert.equal(ws.getCell('B6').font.italic, true);
    assert.equal(ws.getCell('B6').value, 50);
});

test('append rows to a table: the table grows, its filter too; the rest of the sheet stays', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const { after } = await editAndCheck(before, [{ op: 'append_rows', sheet: 'Sales', rows: [['Tape', 'East', 4, 2.5], { Item: 'Glue', Qty: 1 }] }], {
        expect: { touched: [SHEET1, TABLE, 'xl/sharedStrings.xml', 'xl/workbook.xml'] },
    });
    const table = partText(after, TABLE);
    assert.ok(table.includes('ref="A1:D6"'));
    assert.ok(table.includes('<autoFilter ref="A1:D6"'));
    const { sheetjs } = await reopen(after);
    assert.equal(sheetjs.Sheets.Sales.A6.v, 'Glue');
    assert.equal(sheetjs.Sheets.Sales.C6.v, 1);
    assert.equal(sheetjs.Sheets.Sales.G2.f, 'SUM(SalesTable[Qty])');
});

test('append rows warns about a chart that stops at the old last row', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after, result } = await editAndCheck(before, [{ op: 'append_rows', sheet: 'Hours', rows: [['Dee', 3, 50]], fillDown: true }]);
    assert.ok(result.warnings.some((w) => w.includes('Total per person') && w.includes('row 4')));
    assert.ok(partText(after, SHEET1).includes('<conditionalFormatting sqref="B2:B5">'));
    assert.ok(partText(after, SHEET1).includes('<c r="D5" s="4"><f>B5*C5</f><v>150</v></c>'));
});

test('append rows refusals', async () => {
    const rich = await fx.exceljsWorkbookXlsx();
    const blocked = await editRefused(rich, [{ op: 'set_cells', sheet: 'Sales', cells: { B5: 'in the way' } }, { op: 'append_rows', sheet: 'Sales', rows: [['x']] }]);
    assert.ok(blocked.message.includes('not empty'), blocked.message);
    const unknown = await editRefused(rich, [{ op: 'append_rows', sheet: 'Sales', rows: [{ Colour: 'red' }] }]);
    assert.ok(unknown.message.includes('Item (A)'), unknown.message);
    const empty = await editRefused(rich, [{ op: 'append_rows', sheet: 'Sales', rows: [] }]);
    assert.ok(empty.message.includes('needs "rows"'));
});

test('append a column to a table: header format, formula per row, table column, width', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const op = { op: 'append_column', sheet: 'Sales', header: 'Total', formula: '=C2*D2', numberFormat: '0.00' };
    const { after, result } = await editAndCheck(before, [op]);
    assert.match(result.applied[0].summary, /column E "Total"/);
    const table = partText(after, TABLE);
    assert.ok(table.includes('ref="A1:E4"'));
    assert.ok(table.includes('<tableColumn id="5" name="Total"/></tableColumns>'));
    assert.ok(table.includes('<tableColumns count="5">'));
    const { sheetjs } = await reopen(after);
    const s = sheetjs.Sheets.Sales;
    assert.deepEqual(['E2', 'E3', 'E4'].map((a) => s[a].f), ['C2*D2', 'C3*D3', 'C4*D4']);
    assert.equal(s.E1.v, 'Total');
    assert.equal(s.E3.z, '0.00');
});

test('append a column next to the data: the margin column case', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'append_column', sheet: 'Hours', header: 'Margin', formula: '=D2*0.2' }]);
    const sheet = partText(after, SHEET1);
    assert.ok(sheet.includes('<c r="E1" s="3" t="inlineStr"><is><t>Margin</t></is></c>'), 'header in the format of D1');
    assert.ok(sheet.includes('<c r="E4" s="4"><f>D4*0.2</f><v>140</v></c>'), 'data in the format of column D');
    assert.ok(sheet.includes('<col min="5" max="5" width="14" customWidth="1"/>'), 'width of column D');
    const { exceljs } = await reopen(after);
    assert.equal(exceljs.getWorksheet('Hours').getCell('E3').numFmt, '"€ "#,##0.00');
});

test('append a column with values; refusals', async () => {
    const before = await fx.spreadsheetToolXlsx();
    const { after } = await editAndCheck(before, [{ op: 'append_column', sheet: 'Hours', header: 'Team', values: ['Red', 'Blue'] }]);
    const { sheetjs } = await reopen(after);
    assert.deepEqual([sheetjs.Sheets.Hours.E2.v, sheetjs.Sheets.Hours.E3.v, sheetjs.Sheets.Hours.E4], ['Red', 'Blue', undefined]);
    const rich = await fx.exceljsWorkbookXlsx();
    for (const [op, words] of [
        [{ op: 'append_column', sheet: 'Sales', header: 'qty', values: [1] }, 'already has a column'],
        [{ op: 'append_column', sheet: 'Sales', header: 'X', values: [1], formula: '=A1' }, 'not both'],
        [{ op: 'append_column', sheet: 'Sales', header: 'X', values: [1, 2, 3, 4] }, 'only 3 rows'],
        [{ op: 'append_column', sheet: 'Sales', header: '' }, 'needs "header"'],
    ]) {
        const refused = await editRefused(rich, [op]);
        assert.ok(refused.message.includes(words), refused.message);
    }
});
