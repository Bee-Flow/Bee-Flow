'use strict';
/**
 * core/documents/ooxml/xlsx "cells" view as compact text: the summary first (sheets, used
 * ranges, header rows, tables, number formats, formula counts, warnings), rows as lines scoped
 * by range or refs, formats only on request, runs of empty cells collapsed, paging with a
 * cursor; and its size against the structured view for 200 rows × 8 columns.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/cellsText.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { openPackage } = require('../package.mts');
const { inspectWorkbook } = require('./inspect.mts');
const { fixtures: fx } = require('./xlsx.testkit');

const inspect = async (buffer, args) => inspectWorkbook(await openPackage(buffer), args);

/** 200 data rows × 8 columns: text, numbers, a currency, a formula, a date, a percentage. */
async function salesSheet(rows = 200) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(['Name', 'Qty', 'Price', 'Total', 'Date', 'Region', 'Share', 'Note']);
    for (let r = 2; r <= rows + 1; r += 1) {
        ws.addRow([`Item ${r}`, r % 17, (r % 9) + 0.25, { formula: `B${r}*C${r}`, result: (r % 17) * ((r % 9) + 0.25) }, new Date(Date.UTC(2026, 0, 1 + (r % 28))), r % 2 ? 'North' : 'South', (r % 10) / 10, r % 5 ? '' : 'check']);
    }
    ws.getColumn(3).numFmt = '"€ "#,##0.00';
    ws.getColumn(4).numFmt = '"€ "#,##0.00';
    ws.getColumn(5).numFmt = 'yyyy-mm-dd';
    ws.getColumn(7).numFmt = '0%';
    ws.getCell('B7').value = '12';
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('the summary comes first: sheets, header, columns with kinds and formats, formulas, warnings, first rows', async () => {
    const view = await inspect(await salesSheet(), { view: 'cells' });
    const lines = view.text.split('\n');
    assert.equal(lines[0], 'workbook 1 sheet; date system 1900');
    assert.equal(lines[1], 'sheet Data!A1:H201: 201 rows × 8 columns; header row 1; frozen 1 row, 0 columns');
    assert.equal(lines[2], '  columns: A "Name" string · B "Qty" number · C "Price" number "\\"€ \\"#,##0.00" · D "Total" formula "\\"€ \\"#,##0.00" · E "Date" date "yyyy-mm-dd" · F "Region" string · G "Share" number "0%" · H "Note" string');
    assert.ok(lines[3].startsWith('  formulas 200 (first D2 =B2*C2)'), lines[3]);
    assert.ok(lines[4].includes('B: 1 number stored as text (B7)'), lines[4]);
    assert.equal(lines[5], '  A1:H1 | "Name" | "Qty" | "Price" | "Total" | "Date" | "Region" | "Share" | "Note"');
    assert.ok(lines[6].startsWith('  A2:H2 | "Item 2" | 2 | 2.25 | =B2*C2 → 4.5 | 2026-01-03 | "South" | 0.2'), lines[6]);
    assert.ok(view.text.length < 1200, `summary ${view.text.length} chars`);
});

test('rows as lines for a range (sheet in the ref), refs as blocks, empty runs collapsed, formats on request', async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const view = await inspect(before, { view: 'cells', range: 'Calc!A1:I3' });
    assert.equal(view.text, [
        'Calc!A1:I3 (hidden columns I)',
        'A1:G1 | "A" | "B" | "Product" | _ | "Array" | "When" | "Merged"',
        'A2:I2 | 2 | 3 | =A2*B2 → 6 | _ | =SUM(A2:A5*B2:B5) → 140 | 2026-01-31 | _×2 | "hidden column"',
        'A3:F3 | 4 | 5 | =A3*B3 → 20 | _×2 | TRUE',
    ].join('\n'));
    const refs = await inspect(before, { view: 'cells', refs: ['Calc!E1:F2', 'Calc!7:7'], fields: ['format'] });
    assert.equal(refs.text, [
        'Calc!E1:F2',
        'E1:F1 | "Array" | "When"',
        'E2:F2 | =SUM(A2:A5*B2:B5) → 140 | 2026-01-31·s1',
        'styles: s1 fmt "yyyy-mm-dd"',
        'Calc!A7:I7 (hidden columns I)',
        'A7 | "hidden row" (hidden row)',
    ].join('\n'));
    const fmt = await inspect(before, { view: 'cells', range: 'Calc!F2', fields: ['format'] });
    assert.ok(fmt.text.endsWith('F2 | 2026-01-31·s1\nstyles: s1 fmt "yyyy-mm-dd"'), fmt.text);
    assert.deepEqual(await inspect(before, { view: 'cells', range: 'Nope!A1' }), { view: 'cells', error: 'There is no sheet called "Nope". The sheets are: Sales, Calc, Locked, Secret.' });
    assert.ok((await inspect(before, { view: 'cells', range: 'A1:' })).error.includes('There is no sheet called "A1:"'));
    assert.ok((await inspect(before, { view: 'cells', range: 42 })).error.includes('is not a range'));
});

test('pages: at most OFFICE_INSPECT_MAX_ROWS rows, the cursor reads on without gaps', async (t) => {
    t.after(() => { delete process.env.OFFICE_INSPECT_MAX_ROWS; });
    process.env.OFFICE_INSPECT_MAX_ROWS = '3';
    const buffer = await salesSheet(10);
    const first = await inspect(buffer, { view: 'cells', range: 'Data!A1:B11' });
    assert.equal(first.nextCursor, '0:4');
    assert.deepEqual(first.text.split('\n').slice(1).map((l) => l.split(' ')[0]), ['A1:B1', 'A2:B2', 'A3:B3']);
    const second = await inspect(buffer, { view: 'cells', range: 'Data!A1:B11', cursor: first.nextCursor });
    assert.ok(second.text.startsWith('Data!A1:B11 from row 4\nA4:B4 |'), second.text);
    const refs = await inspect(buffer, { view: 'cells', refs: ['Data!A1:A2', 'Data!B1:B5'] });
    assert.equal(refs.nextCursor, '1:2', 'the second block continues at its row 2');
});

test('size: 200 rows × 8 columns as lines take a fraction of the structured readings', async (t) => {
    const buffer = await salesSheet(200);
    const args = { range: 'Data!A1:H201' };
    process.env.OFFICE_INSPECT_MAX_CHARS = '0';
    process.env.OFFICE_INSPECT_MAX_ROWS = '0';
    t.after(() => { delete process.env.OFFICE_INSPECT_MAX_CHARS; delete process.env.OFFICE_INSPECT_MAX_ROWS; });
    const structured = JSON.stringify(await inspect(buffer, { view: 'cellData', sheet: 'Data', range: 'A1:H201' })).length;
    const text = await inspect(buffer, { view: 'cells', ...args });
    const withFormat = await inspect(buffer, { view: 'cells', ...args, fields: ['format'] });
    t.diagnostic(`200×8 cells: structured ${structured} chars, lines ${text.text.length} chars, lines with formats ${withFormat.text.length} chars`);
    assert.equal(text.text.split('\n').length, 202);
    assert.ok(text.text.length * 4 < structured, `${text.text.length} vs ${structured}`);
    assert.ok(text.text.length < 200 * 8 * 12, `about 12 characters a cell or less: ${text.text.length}`);
    assert.ok(withFormat.text.length < text.text.length * 1.5, `formats add keys, not words: ${withFormat.text.length}`);
});
