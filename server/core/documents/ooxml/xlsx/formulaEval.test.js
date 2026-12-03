'use strict';
/**
 * core/documents/ooxml/xlsx/formulaEval.mts and formulaEngineText.mts: formulas of a workbook
 * computed by the product's own formula engine, across sheets, with Excel's results; what the
 * engine cannot compute the way Excel does gives null, and so does everything that reads it.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/formulaEval.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { openPackage } = require('../package.mts');
const { XlsxDraft } = require('./draft.mts');
const { WorkbookReader } = require('./reader.mts');
const { FormulaModel } = require('./formulaEval.mts');
const { engineFormula } = require('./formulaEngineText.mts');

const SHEETS = {
    alias: (name) => ({ data: 'WS_0', 'q1 data': 'WS_1' })[name.toLowerCase()] ?? null,
    extent: (name) => (name === null ? { rows: 9, cols: 4 } : { rows: 40, cols: 7 }),
    date1904: false,
};

test('a formula in the engine\'s terms: sheet aliases, whole columns and rows bounded, newer prefixes dropped', () => {
    assert.equal(engineFormula('SUM(\'Q1 data\'!B:B)*21%', SHEETS), '=SUM(WS_1!B1:B40)*21%');
    assert.equal(engineFormula('Data!$A$1+SUM(2:3)', SHEETS), '=WS_0!$A$1+SUM(A2:D3)');
    assert.equal(engineFormula('_xlfn.CONCAT(A1," ",B1)&"!"', SHEETS), '=CONCAT(A1," ",B1)&"!"');
    for (const refused of ['XIRR(A1:A3,B1:B3)', 'Rate*A1', 'SUM(Table1[Amount])', '[1]Data!A1', 'Jan:Mar!A1', 'SUM({1,2})', '#N/A', '@A1:A3', 'Other!A1', 'SUM(']) {
        assert.equal(engineFormula(refused, SHEETS), null, refused);
    }
    assert.equal(engineFormula('TODAY()', { ...SHEETS, date1904: true }), null, 'dates counted from 1904');
});

async function book() {
    const wb = new ExcelJS.Workbook();
    const data = wb.addWorksheet('Data');
    const rows = [['Item', 'Region', 'Qty', 'Price'], ['Pens', 'North', 3, 1.5], ['Tape', 'South', 4, 2.25], ['Glue', 'North', 2, -3.456], ['Clips', 'East', '12', 0.5]];
    rows.forEach((r, i) => data.getRow(i + 1).values = r);
    const formulas = {
        F1: 'C2*D2+10%', F2: 'SUM(C2:C5)', F3: 'AVERAGE(D2:D5)', F4: 'MIN(D2:D5)', F5: 'MAX(D2:D5)', F6: 'COUNT(C2:C5)', F7: 'COUNTA(A2:A5)',
        F8: 'ROUND(D4,2)', F9: 'ROUNDUP(D4,1)', F10: 'ROUNDDOWN(D4,1)', F11: 'ABS(D4)', F12: 'IF(C2>2,"many","few")', F13: 'AND(C2>1,C3>1)',
        F14: 'OR(C2>5,C3>5)', F15: 'SUMIF(B2:B5,"North",C2:C5)', F16: 'COUNTIF(B2:B5,"North")', F17: 'VLOOKUP("Tape",A2:D5,4,FALSE)',
        F18: 'A2&" x "&C2', F19: '\'Q1 data\'!A1*2', F20: 'SUM(C:C)', F21: 'XIRR(C2:C5,D2:D5)', F22: 'F21+1', F23: 'TODAY()', F24: 'Rate*2',
        F25: '1/0',
    };
    for (const [address, formula] of Object.entries(formulas)) data.getCell(address).value = { formula };
    data.getCell('G1').value = { formula: 'C2*100', result: 999 };
    wb.addWorksheet('Q1 data').getCell('A1').value = 21;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

const valueOf = (model, part, row) => {
    const r = model.results(part).get(`${row}:6`);
    return r === null ? null : r.kind === 'number' ? Math.round(r.value * 1e9) / 1e9 : r.value;
};

test('every listed function computes as Excel does; text numbers stay out of sums; unknown parts give null', async () => {
    const reader = new WorkbookReader(new XlsxDraft(await openPackage(await book())));
    const part = reader.wb.sheets[0].part;
    const model = new FormulaModel(reader, { now: new Date(Date.UTC(2026, 11, 2)) });
    const expected = [4.6, 9, 0.1985, -3.456, 2.25, 3, 4, -3.46, -3.5, -3.4, 3.456, 'many', true, false, 5, 2, 2.25, 'Pens x 3', 42, 9, null, null, 46358, null, '#DIV/0!'];
    expected.forEach((want, i) => assert.deepEqual(valueOf(model, part, i + 1), want, `F${i + 1}`));
    assert.deepEqual(model.valueAt(part, 1, 7), { kind: 'number', value: 999 }, 'a stored result is read as it is');
    assert.deepEqual(model.valueAt(part, 5, 3), { kind: 'string', value: '12' });
});

test('a sheet in `recompute` computes its stored results again; a sheet above the cell cap is not computed', async () => {
    const reader = new WorkbookReader(new XlsxDraft(await openPackage(await book())));
    const part = reader.wb.sheets[0].part;
    const fresh = new FormulaModel(reader, { recompute: new Set([part]) });
    assert.deepEqual(fresh.results(part).get('1:7'), { kind: 'number', value: 300 });
    const capped = new FormulaModel(reader, { maxCells: 10 });
    assert.equal(capped.results(part), null);
    assert.equal(capped.valueAt(part, 2, 3), null);
});
