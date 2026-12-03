'use strict';
/**
 * Existing calculations stay unless the person asked: set_cells over a cell that holds a formula,
 * or a formula over a value in a column that holds formulas, is refused without replaceFormula
 * (core/documents/ooxml/xlsx/setCells.mts). An operation without a sheet takes the workbook's only
 * worksheet; with several it is refused with their names (editContext.mts sheet()).
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/formulaGuard.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { editAndCheck, editRefused } = require('./xlsx.testkit');

async function book(sheets = ['Offerte']) {
    const wb = new ExcelJS.Workbook();
    for (const name of sheets) {
        const ws = wb.addWorksheet(name);
        ws.addRow(['Item', 'Qty', 'Price', 'Total']);
        ws.addRow(['Pens', 3, 1.5, { formula: 'B2*C2', result: 4.5 }]);
        ws.addRow(['Ink', 2, 4, { formula: 'B3*C3', result: 8 }]);
        ws.addRow(['Paper', 1, 6, 6]);
        ws.addRow(['Total', null, null, { formula: 'SUM(D2:D4)', result: 18.5 }]);
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
}

const set = (cells, extra = {}) => ({ op: 'set_cells', sheet: 'Offerte', cells, ...extra });

test('a formula cell or the total is not overwritten without replaceFormula; the refusal names the cells', async () => {
    const before = await book();
    const refused = await editRefused(before, [set({ D5: 18.5, D2: { formula: '=B2*C2*1.21' } })]);
    assert.equal(refused.message, 'Operation 1 (set_cells): set_cells would replace the formulas in D5, D2 on "Offerte". Existing formulas and totals stay unless the person asked to change them; if they did, repeat with replaceFormula: true.');
    await editAndCheck(before, [set({ D2: { formula: '=B2*C2*1.21' } }, { replaceFormula: true })]);
});

test('a formula over a value in a column that holds formulas is refused; values, and formulas in empty cells, are fine', async () => {
    const before = await book();
    const refused = await editRefused(before, [set({ D4: { formula: '=B4*C4' } })]);
    assert.ok(refused.message.includes('the value in D4 (a column with formulas)'), refused.message);
    await editAndCheck(before, [set({ B2: 4, C4: 7, E2: { formula: '=D2*0.21' } })]);
});

test('an operation without a sheet: the only worksheet; several worksheets: refused with their names', async () => {
    const one = await book();
    await editAndCheck(one, [{ op: 'add_conditional_format', range: 'D2:D4', kind: 'cellIs', operator: 'greaterThan', value: 5, fill: '#FFC7CE' }]);
    const two = await book(['Q1', 'Q2']);
    const refused = await editRefused(two, [{ op: 'add_conditional_format', range: 'D2:D4', kind: 'dataBar' }]);
    assert.ok(refused.message.endsWith('Say which sheet to change: "Q1", "Q2".'), refused.message);
});
