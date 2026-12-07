'use strict';
/**
 * Opt-in: core/documents/ooxml/xlsx edits checked by a real office suite. Skipped unless
 * LibreOffice is on the PATH (soffice or libreoffice) or OFFICE_TEST_SOFFICE names it.
 *
 *   (a) LibreOffice writes a workbook from a generated one (its own XML: x14ac, mc:Ignorable,
 *       its style and shared-string layout); the edits run on that file and pass every check
 *       of the other tests (parts, spans, invariants);
 *   (b) LibreOffice loads every edited result and saves it again: a load error fails the test,
 *       and the values it read back are compared with what the edit wrote and with every
 *       untouched cell of the original;
 *   (c) the formatting operations and pictures: LibreOffice loads them, keeps the frozen pane,
 *       the fonts, the conditional formats and the pictures, and recalculates the formulas;
 *   (d) charts add_chart puts in: LibreOffice loads them and writes them back with their references.
 *
 * Run: cd server && OFFICE_TEST_SOFFICE=/path/to/soffice node --test core/documents/ooxml/xlsx/libreoffice.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { editAndCheck, fixtures: fx } = require('./xlsx.testkit');
const { officeSuite } = require('./officeSuite.testkit');

const { skip, throughLibreOffice } = officeSuite({ prefix: 'xlsx-lo-' });

function values(buffer) {
    const XLSX = require('@e965/xlsx');
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const out = {};
    for (const name of wb.SheetNames) {
        for (const [address, cell] of Object.entries(wb.Sheets[name])) {
            if (!address.startsWith('!') && cell.v !== undefined && cell.v !== '') out[`${name}!${address}`] = cell.v;
        }
    }
    return out;
}

/** Every value of `before` is in `after` unless the cell is listed as changed. */
function assertUntouchedKept(before, after, changed) {
    for (const [key, value] of Object.entries(before)) {
        if (changed.some((c) => key === c || key.startsWith(`${c}!`))) continue;
        assert.deepEqual(after[key], value, `${key} changed`);
    }
}

const EDITS = {
    'exceljs workbook': {
        build: fx.exceljsWorkbookXlsx,
        operations: [
            { op: 'set_cells', sheet: 'Calc', cells: { C2: 100, A2: 3 }, replaceFormula: true },
            { op: 'append_rows', sheet: 'Sales', rows: [['Tape', 'East', 4, 2.5]] },
            { op: 'append_column', sheet: 'Sales', header: 'Total', formula: '=C2*D2', numberFormat: '0.00' },
            { op: 'format_range', sheet: 'Calc', range: 'A1:C5', bold: true, fill: 'lightblue', border: { style: 'thin', sides: 'outline' } },
            { op: 'set_column_width', sheet: 'Calc', columns: 'B:C', width: 18 },
            { op: 'add_sheet', name: 'Notes', rows: [['Checked', { date: '2026-03-01' }]] },
        ],
        changed: ['Calc!C2', 'Calc!A2', 'Sales!A5', 'Sales!B5', 'Sales!C5', 'Sales!D5', 'Sales!E1', 'Sales!E2', 'Sales!E3', 'Sales!E4', 'Sales!E5', 'Sales!G2', 'Calc!E2'],
        expect: { 'Calc!C2': 100, 'Sales!E3': 8.5, 'Sales!A5': 'Tape', 'Notes!A1': 'Checked' },
    },
    'create_spreadsheet workbook (chart, inline strings)': {
        build: fx.spreadsheetToolXlsx,
        operations: [
            { op: 'append_rows', sheet: 'Hours', rows: [['Dee', 3, 50]], fillDown: true },
            { op: 'append_column', sheet: 'Hours', header: 'Margin', formula: '=D2*0.2' },
            { op: 'rename_sheet', sheet: 'Hours', name: 'Hours 2026' },
        ],
        changed: ['Hours'],
        expect: { 'Hours 2026!D5': 150, 'Hours 2026!E2': 96, 'Hours 2026!A5': 'Dee' },
    },
    'office-like workbook (rich text, x14)': {
        build: fx.officeLikeXlsx,
        operations: [{ op: 'set_cells', sheet: 'Sheet1', cells: { B3: 25, C1: 'New' } }, { op: 'append_rows', sheet: 'Sheet1', rows: [['Name', 7]] }],
        changed: ['Sheet1!B3', 'Sheet1!B4', 'Sheet1!C1'],
        expect: { 'Sheet1!B4': 35, 'Sheet1!B5': 7, 'Sheet1!B1': 'Bold part' },
    },
};

/** A small PNG as the tool layer hands it to the engine. */
async function picture() {
    const bytes = await require('sharp')({ create: { width: 48, height: 24, channels: 3, background: '#0F766E' } }).png().toBuffer();
    return { bytes: new Uint8Array(bytes), contentType: 'image/png', widthPx: 48, heightPx: 24, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex'), name: 'logo.png' };
}

test('LibreOffice loads every formatting operation and the picture; formulas recalculate to the same values', { skip, timeout: 600_000 }, async () => {
    const before = await fx.exceljsWorkbookXlsx();
    const operations = [
        { op: 'format_range', range: 'Calc!A1:F1', fontName: 'Arial', fontSize: 13, bold: true },
        { op: 'freeze_panes', sheet: 'Calc', rows: 1, columns: 1 },
        { op: 'autofit_columns', sheet: 'Calc' },
        { op: 'set_table_style', table: 'SalesTable', style: 'TableStyleLight9', bandedRows: false },
        { op: 'add_conditional_format', range: 'Calc!B2:B5', kind: 'dataBar' },
        { op: 'add_conditional_format', range: 'Calc!C2:C5', kind: 'colorScale' },
        { op: 'add_conditional_format', range: 'Sales!C2:C4', kind: 'cellIs', operator: 'greaterThan', value: 2, fill: '#FFEB9C' },
        { op: 'insert_picture', sheet: 'Calc', anchor: 'K2', image: await picture(), width: 96 },
        { op: 'insert_picture', anchor: 'Sales!F6', image: await picture() },
        { op: 'set_cells', sheet: 'Calc', cells: { A3: 10 } },
    ];
    const { after } = await editAndCheck(before, operations);
    const out = throughLibreOffice(after);
    const original = values(throughLibreOffice(before));
    const reread = values(out);
    assert.equal(reread['Calc!A3'], 10);
    assert.equal(reread['Calc!C3'], 50, 'the shared formula reads the new value');
    assertUntouchedKept(original, reread, ['Calc!A3', 'Calc!C3', 'Calc!E2']);
    assert.equal(reread['Calc!E2'], 2 * 3 + 10 * 5 + 6 * 7 + 8 * 9, 'the array formula reads the new value');
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(out);
    const calc = wb.getWorksheet('Calc');
    assert.equal(calc.views[0].state, 'frozen', 'the frozen pane survives LibreOffice');
    assert.equal(calc.getCell('A1').font.name, 'Arial');
    assert.ok(calc.getImages().length >= 1 && wb.getWorksheet('Sales').getImages().length >= 1, 'both pictures survive');
    assert.ok(calc.conditionalFormattings.length >= 3, `conditional formats: ${calc.conditionalFormattings.length}`);
});

test('LibreOffice loads a chart add_chart put in, keeps it and its references, and the cells stay', { skip, timeout: 600_000 }, async () => {
    const before = await fx.spreadsheetToolXlsx();
    const operations = [
        { op: 'add_chart', sheet: 'Hours', type: 'column', dataRange: 'A1:C4', title: 'Hours and rate' },
        { op: 'add_chart', sheet: 'Chart', type: 'line', dataRange: 'Hours!A1:B4', anchor: 'A30' },
    ];
    const { after } = await editAndCheck(before, operations);
    const out = throughLibreOffice(after);
    assertUntouchedKept(values(throughLibreOffice(before)), values(out), []);
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(out);
    const charts = await Promise.all(Object.keys(zip.files).filter((n) => n.startsWith('xl/charts/chart')).map((n) => zip.file(n).async('string')));
    assert.equal(charts.length, 3, 'the chart the build made and both new ones');
    assert.ok(charts.some((xml) => xml.includes('Hours and rate') && xml.includes('$C$2:$C$4')), 'the column chart reads both series');
    assert.ok(charts.some((xml) => xml.includes('<c:lineChart>')), 'the line chart');
});

for (const [name, edit] of Object.entries(EDITS)) {
    test(`LibreOffice loads the edited ${name} with the values as written`, { skip, timeout: 600_000 }, async () => {
        const before = await edit.build();
        const { after } = await editAndCheck(before, edit.operations);
        const original = values(throughLibreOffice(before));
        const reread = values(throughLibreOffice(after));
        for (const [key, value] of Object.entries(edit.expect)) assert.deepEqual(reread[key], value, key);
        assertUntouchedKept(original, reread, edit.changed);
    });
}

test('a workbook LibreOffice wrote is edited with the same guarantees and loads again', { skip, timeout: 600_000 }, async () => {
    const written = throughLibreOffice(await fx.exceljsWorkbookXlsx());
    const operations = [
        { op: 'set_cells', sheet: 'Calc', cells: { A3: 40, J1: 'Extra' } },
        { op: 'append_rows', sheet: 'Sales', rows: [['Tape', 'East', 4, 2.5]] },
        { op: 'format_range', sheet: 'Sales', range: 'A1:D1', italic: true },
        { op: 'rename_sheet', sheet: 'Calc', name: 'Calc 2' },
    ];
    const { after } = await editAndCheck(written, operations);
    const reread = values(throughLibreOffice(after));
    assert.equal(reread['Calc 2!A3'], 40);
    assert.equal(reread['Calc 2!C3'], 200, 'the shared formula is recalculated on load');
    assert.equal(reread['Sales!A5'], 'Tape');
    assertUntouchedKept(values(written), reread, ['Calc', 'Sales!A5', 'Sales!B5', 'Sales!C5', 'Sales!D5', 'Sales!G2']);
});
