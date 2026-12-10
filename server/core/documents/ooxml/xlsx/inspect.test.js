'use strict';
/**
 * core/documents/ooxml/xlsx inspect: the overview (sheets with state, data range, frozen
 * panes, header guess, tables, merges, names, formats, validations, charts, pivots,
 * protection), the cells view (values, shared and array formulas, dates in both date
 * systems, hidden rows and columns, paging) and the styles view.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/inspect.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { inspectWorkbook } = require('./inspect.mts');
const { fixtures: fx } = require('./xlsx.testkit');

async function inspect(buffer, args) {
    return inspectWorkbook(await openPackage(buffer), args);
}

function withEnv(values, fn) {
    const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
    Object.assign(process.env, values);
    return fn().finally(() => {
        for (const [k, v] of Object.entries(saved)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
}

test('overview: sheets, states, tables, merges, names, formats, validations, protection', async () => {
    const view = await inspect(await fx.exceljsWorkbookXlsx(), { view: 'overview' });
    assert.equal(view.format, 'xlsx');
    assert.equal(view.packageHash.length, 64);
    assert.deepEqual(view.sheets.map((s) => [s.name, s.state]), [['Sales', 'visible'], ['Calc', 'visible'], ['Locked', 'visible'], ['Secret', 'veryHidden']]);
    const [sales, calc, locked] = view.sheets;
    assert.deepEqual(sales.frozen, { rows: 1, columns: 0 });
    assert.deepEqual(sales.tables, [{ name: 'SalesTable', ref: 'A1:D4', columns: ['Item', 'Region', 'Qty', 'Price'], totalsRow: false }]);
    assert.deepEqual(sales.headerRow.cells.map((c) => c.text), ['Item', 'Region', 'Qty', 'Price']);
    assert.equal(sales.hasFormulas, true);
    assert.deepEqual(calc.merges, ['G1:H1']);
    assert.deepEqual(calc.conditionalFormats, [{ range: 'A2:A5', kinds: ['cellIs'] }]);
    assert.deepEqual(calc.dataValidations, [{ range: 'B2', type: 'list' }]);
    assert.deepEqual(calc.hiddenColumns, ['I']);
    assert.equal(calc.comments, 1);
    assert.ok(calc.numberFormats.some((f) => f.column === 'F' && f.format === 'yyyy-mm-dd'));
    assert.equal(calc.usedRange, 'A1:I7');
    assert.equal(locked.protected, true);
    const names = Object.fromEntries(view.definedNames.map((d) => [d.name, d]));
    assert.equal(names.Qty.formula, 'Sales!$C$2:$C$4');
    assert.equal(names['_xlnm.Print_Area'].scope, 'Calc');
});

test('overview: charts with the ranges they read, number formats per column', async () => {
    const view = await inspect(await fx.spreadsheetToolXlsx(), {});
    const [hours, chart] = view.sheets;
    assert.deepEqual(chart.charts.map((c) => [c.title, c.ranges]), [['Total per person', ["'Hours'!$D$1", "'Hours'!$A$2:$A$4", "'Hours'!$D$2:$D$4"]]]);
    assert.deepEqual(hours.numberFormats, [{ column: 'C', format: '"€ "#,##0.00' }, { column: 'D', format: '"€ "#,##0.00' }]);
    assert.deepEqual(hours.conditionalFormats, [{ range: 'B2:B4', kinds: ['cellIs'] }]);
});

test('cells: shared and array formulas, dates, booleans, errors, hidden rows and columns', async () => {
    const view = await inspect(await fx.exceljsWorkbookXlsx(), { view: 'cellData', sheet: 'calc' });
    const cells = Object.fromEntries(view.rows.flatMap((r) => r.cells.map((c) => [c.address, c])));
    assert.equal(cells.C3.formula, 'A3*B3');
    assert.equal(cells.C3.formulaKind, 'shared');
    assert.equal(cells.C3.value, 20);
    assert.equal(cells.E2.formulaKind, 'array');
    assert.equal(cells.E2.arrayRange, 'E2');
    assert.deepEqual([cells.F2.kind, cells.F2.value, cells.F2.numberFormat], ['date', '2026-01-31', 'yyyy-mm-dd']);
    assert.deepEqual([cells.F3.kind, cells.F3.value], ['boolean', true]);
    assert.deepEqual([cells.F4.kind, cells.F4.value], ['error', '#N/A']);
    assert.equal(cells.I2.hiddenColumn, true);
    assert.equal(view.rows.find((r) => r.row === 7).hidden, true);
    assert.equal(cells.G1.value, 'Merged');
});

test('cells: inline strings, the 1904 date system, a range', async () => {
    const inline = await inspect(await fx.spreadsheetToolXlsx(), { view: 'cellData', sheet: 'Hours', range: 'A2:B2' });
    assert.deepEqual(inline.rows[0].cells.map((c) => c.value), ['Ann', 12]);
    const dates = await inspect(await fx.exceljs1904Xlsx(), { view: 'cellData', sheet: 'Dates' });
    assert.equal(dates.rows[1].cells[0].value, '2026-01-31');
});

test('cells and overview are paged under the caps', async () => {
    await withEnv({ OFFICE_INSPECT_MAX_ROWS: '2' }, async () => {
        const buffer = await fx.exceljsWorkbookXlsx();
        const first = await inspect(buffer, { view: 'cellData', sheet: 'Calc' });
        assert.deepEqual(first.rows.map((r) => r.row), [1, 2]);
        assert.equal(first.nextCursor, '3');
        const second = await inspect(buffer, { view: 'cellData', sheet: 'Calc', cursor: first.nextCursor });
        assert.deepEqual(second.rows.map((r) => r.row), [3, 4]);
        const overview = await inspect(buffer, { view: 'overview' });
        assert.equal(overview.sheets.length, 2);
        assert.equal(overview.nextCursor, '2');
    });
    await withEnv({ OFFICE_INSPECT_MAX_CHARS: '300' }, async () => {
        const page = await inspect(await fx.exceljsWorkbookXlsx(), { view: 'cellData', sheet: 'Calc' });
        assert.ok(page.rows.length >= 1 && page.nextCursor);
    });
});

test('styles view and errors', async () => {
    const view = await inspect(await fx.spreadsheetToolXlsx(), { view: 'styles' });
    assert.equal(view.total, 5);
    assert.deepEqual(view.cellFormats[3], { index: 3, numberFormat: 'General', font: { bold: true, size: 11, name: 'Calibri' }, fill: '#DDEBF7', locked: true });
    assert.equal(view.cellFormats[4].numberFormat, '"€ "#,##0.00');
    const missing = await inspect(await fx.spreadsheetToolXlsx(), { view: 'cellData', sheet: 'Nope' });
    assert.ok(missing.error.includes('no sheet called "Nope"'));
    const wrong = await inspect(await fx.spreadsheetToolXlsx(), { view: 'slides' });
    assert.ok(wrong.error.includes('overview, cells, totals, styles'));
    const docx = await inspect(await fx.docxLibraryDocx(), {});
    assert.ok(docx.error.includes('not an Excel workbook'));
});
