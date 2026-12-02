'use strict';
/**
 * core/documents/ooxml/xlsx selection block and its worker job 'xlsx.selection': a range with
 * its table, header and looks under 800 characters for 5 × 4 cells, whole columns and rows
 * limited to the data and sampled when long, a whole sheet as its summary, unknown refs left out.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/selection.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { runOoxmlJobInProcess } = require('../worker.mts');
const { fixtures: fx } = require('./xlsx.testkit');

const select = async (buffer, refs, file) => (await runOoxmlJobInProcess({ handler: 'xlsx.selection', buffer, args: { refs, file } })).result;

async function budget(rows = 40) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Budget 2027');
    ws.addRow(['Post', 'Q1', 'Q2', 'Q3', 'Q4']);
    for (let r = 2; r <= rows + 1; r += 1) ws.addRow([`Post ${r}`, r * 100, r * 110, r * 120, { formula: `SUM(B${r}:D${r})`, result: r * 330 }]);
    ws.getRow(1).font = { bold: true };
    for (const c of ['B', 'C', 'D', 'E']) ws.getColumn(c).numFmt = '#,##0';
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('a 5 × 4 range: size, header above it, rows with looks, how to edit; under 800 characters', async (t) => {
    const out = await select(await budget(), ["'Budget 2027'!B3:E7"], 'Budget.xlsx v3 = latest');
    t.diagnostic(`5×4 selection block: ${out.text.length} chars`);
    assert.deepEqual(out.known, ["'Budget 2027'!B3:E7"]);
    assert.deepEqual(out.roles, { "'Budget 2027'!B3:E7": 'range' });
    const lines = out.text.split('\n');
    assert.equal(lines[0], 'Selection (Budget.xlsx v3 = latest):');
    assert.equal(lines[1], "'Budget 2027'!B3:E7 (5 rows × 4 columns)");
    assert.equal(lines[2], 'header B1:E1 | "Q1" | "Q2" | "Q3" | "Q4"');
    assert.equal(lines[3], 'B3:E3 | 300·s1 | 330·s1 | 360·s1 | =SUM(B3:D3) → 990·s1');
    assert.equal(lines[8], 'styles: s1 fmt "#,##0"');
    assert.ok(lines[9].startsWith('Edit with range "\'Budget 2027\'!B3:E7"'), lines[9]);
    assert.ok(out.text.length < 800, `${out.text.length} chars`);
});

test('whole columns are limited to the data and sampled; a table is named; a sheet gets its summary; unknown refs are listed', async () => {
    const col = await select(await budget(40), ["'Budget 2027'!E:E"]);
    assert.equal(col.roles["'Budget 2027'!E:E"], 'columns');
    assert.ok(col.text.includes("'Budget 2027'!E1:E41 (41 rows × 1 column)"), col.text);
    assert.ok(col.text.includes('… 34 rows …'), col.text);
    assert.ok(col.text.includes('E41 | =SUM(B41:D41) → 13530'), col.text);
    const wb = await fx.exceljsWorkbookXlsx();
    const table = await select(wb, ['Sales!C2:D3', 'Locked', 'Nope!A1', 'Sales!ZZZ']);
    assert.deepEqual(table.known, ['Sales!C2:D3', 'Locked']);
    assert.deepEqual(table.unknown, ['Nope!A1', 'Sales!ZZZ']);
    assert.equal(table.roles.Locked, 'sheet');
    assert.ok(table.text.includes('Sales!C2:D3 (2 rows × 2 columns) in table SalesTable A1:D4'), table.text);
    assert.ok(table.text.includes('header C1:D1 | "Qty" | "Price"'), table.text);
    assert.ok(table.text.includes('sheet Locked!A1: 1 row × 1 column'), table.text);
    assert.deepEqual(await select(wb, ['Nope!A1']), { text: '', known: [], unknown: ['Nope!A1'], roles: {} });
});
