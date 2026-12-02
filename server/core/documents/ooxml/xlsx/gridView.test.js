'use strict';
/**
 * core/documents/ooxml/xlsx 'xlsx.grid': one sheet as plain data for the file panel's grid
 * (shape in OFFICE-FILES-XLSX-API.md): displayed values through the number formats, fonts,
 * colours (theme with tint, indexed), fills, borders, alignment, widths and heights in pixels,
 * frozen panes, merges, tables, hidden rows and columns, and windows of rows with a cap.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/gridView.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { runOoxmlJobInProcess } = require('../worker.mts');
const { applyTint } = require('./themeColors.mts');
const { columnPx } = require('./gridView.mts');
const { fixtures: fx } = require('./xlsx.testkit');

const grid = async (buffer, args = {}) => (await runOoxmlJobInProcess({ handler: 'xlsx.grid', buffer, args })).result;
const cellAt = (sheet, r, c) => sheet.cells.find((x) => x.r === r && x.c === c);

async function styled() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Look');
    ws.getCell('A1').value = 'Title';
    ws.getCell('A1').font = { bold: true, italic: true, size: 14, name: 'Georgia', color: { argb: 'FFC00000' } };
    // Theme slot 4 is accent1, 4F81BD in the theme exceljs writes.
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { theme: 4, tint: 0.5 } };
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    ws.getCell('B1').value = 1234.5;
    ws.getCell('B1').numFmt = '#,##0.00';
    ws.getCell('B1').border = { bottom: { style: 'medium', color: { indexed: 10 } } };
    ws.getCell('C1').value = true;
    ws.getCell('D1').value = 0.125;
    ws.getCell('D1').numFmt = '0.0%';
    ws.getCell('E3').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    ws.getRow(2).height = 30;
    ws.getColumn(1).width = 20;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('values are shown through their formats; fonts, colours, fills, borders and alignment are resolved', async () => {
    const out = await grid(await styled());
    const sheet = out.sheet;
    assert.deepEqual(out.sheets, [{ name: 'Look', index: 0, state: 'visible', kind: 'worksheet' }]);
    assert.equal(sheet.rows, 3);
    assert.equal(sheet.cols, 5);
    assert.deepEqual(cellAt(sheet, 1, 1), {
        r: 1, c: 1, text: 'Title', bold: true, italic: true, wrap: true, font: 'Georgia', size: 14, color: '#C00000',
        fill: `#${applyTint('4F81BD', 0.5)}`, align: 'center', vAlign: 'center',
    });
    assert.deepEqual(cellAt(sheet, 1, 2), { r: 1, c: 2, text: '1,234.50', align: 'right', border: { bottom: { style: 'medium', color: '#FF0000' } } });
    assert.deepEqual(cellAt(sheet, 1, 3), { r: 1, c: 3, text: 'TRUE', align: 'center' });
    assert.equal(cellAt(sheet, 1, 4).text, '12.5%');
    assert.deepEqual(cellAt(sheet, 3, 5), { r: 3, c: 5, text: '', fill: '#FFFF00' }, 'an empty cell with a fill is drawn');
    assert.equal(sheet.colWidths[0], columnPx(20, 7));
    assert.equal(sheet.colWidths[1], sheet.defaultColWidth);
    assert.equal(sheet.defaultRowHeight, 20);
    assert.deepEqual(sheet.rowHeights, { 2: 40 });
});

test('frozen panes, merges, tables, hidden rows and columns, dates, errors and formulas', async () => {
    const wb = await fx.exceljsWorkbookXlsx();
    const sales = (await grid(wb)).sheet;
    assert.equal(sales.name, 'Sales', 'the active tab by default');
    assert.deepEqual(sales.frozen, { rows: 1, cols: 0 });
    assert.deepEqual(sales.tables, [{ name: 'SalesTable', ref: 'A1:D4', style: 'TableStyleMedium2' }]);
    assert.deepEqual(cellAt(sales, 2, 7), { r: 2, c: 7, text: '15', formula: '=SUM(SalesTable[Qty])', align: 'right' });
    const calc = (await grid(wb, { sheet: 'calc' })).sheet;
    assert.deepEqual(calc.merges, [{ ref: 'G1:H1', r: 1, c: 7, rows: 1, cols: 2 }]);
    assert.equal(calc.colWidths[8], 0, 'hidden column I');
    assert.equal(calc.rowHeights[7], 0, 'hidden row 7');
    assert.equal(cellAt(calc, 2, 6).text, '2026-01-31');
    assert.deepEqual(cellAt(calc, 4, 6), { r: 4, c: 6, text: '#N/A', align: 'center' });
    assert.equal(cellAt(calc, 3, 3).formula, '=A3*B3', 'a shared formula as it reads in its cell');
    const secret = await grid(wb, { sheet: 'Nope' });
    assert.equal(secret.sheet, null);
    assert.ok(secret.error.startsWith('There is no sheet called "Nope"'));
    const hours = (await grid(await fx.spreadsheetToolXlsx(), { sheet: 'Hours' })).sheet;
    assert.equal(cellAt(hours, 2, 3).text, '€ 40.00');
    assert.deepEqual(cellAt(hours, 2, 4), { r: 2, c: 4, text: '€ 480.00', formula: '=B2*C2', align: 'right' }, 'a formula without a stored result is computed');
});

test('windows of rows: the default cap, nextRowsFrom, OFFICE_GRID_MAX_ROWS', async (t) => {
    const buffer = await fx.largeXlsx(450);
    const first = (await grid(buffer)).sheet;
    assert.deepEqual(first.window, { rowsFrom: 1, rowsTo: 200, nextRowsFrom: 201 });
    assert.equal(first.rows, 450);
    assert.equal(first.cells.length, 200 * 4);
    assert.equal(cellAt(first, 2, 3).text, '2.50');
    const last = (await grid(buffer, { rowsFrom: 401 })).sheet;
    assert.deepEqual(last.window, { rowsFrom: 401, rowsTo: 450 });
    assert.equal(last.cells[0].r, 401);
    t.after(() => { delete process.env.OFFICE_GRID_MAX_ROWS; });
    process.env.OFFICE_GRID_MAX_ROWS = '10';
    assert.deepEqual((await grid(buffer, { rowsFrom: 5, rowsTo: 100 })).sheet.window, { rowsFrom: 5, rowsTo: 14, nextRowsFrom: 15 });
    process.env.OFFICE_GRID_MAX_ROWS = '0';
    assert.deepEqual((await grid(buffer)).sheet.window, { rowsFrom: 1, rowsTo: 450 });
});
