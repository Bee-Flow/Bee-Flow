'use strict';
/**
 * core/documents/ooxml/xlsx: an edit never changes what an untouched cell shows, and never its
 * stored value unless its formula reads (directly or through other formulas) a cell the edit
 * wrote. A workbook whose stored results are rounded (VAT stored as 238.29 while E2*0.21 is
 * 238.287, number format General) keeps those results when other cells change; the cells of
 * the sheet the edit did not write are byte-identical in the file.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/untouchedCells.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { quarterXlsx } = require('../../../../testUtils/ooxmlXlsxQuarterFixture');
const { editAndCheck } = require('./xlsx.testkit');
const { openPackage } = require('../package.mts');
const { walkXml, attributeValue } = require('../xmlSpans.mts');
const { runOoxmlJobInProcess } = require('../worker.mts');

/** The edit applied with the package checks of the test kit; the edited bytes and the result. */
async function edited(buffer, operations) {
    const { after, result } = await editAndCheck(buffer, operations);
    return { buffer: after, result };
}

/** "Sheet!A1" -> the text the grid shows, for every cell of every worksheet. */
async function shown(buffer) {
    const first = (await runOoxmlJobInProcess({ handler: 'xlsx.grid', buffer, args: { locale: 'nl' } })).result;
    const out = new Map();
    for (const s of first.sheets.filter((x) => x.kind === 'worksheet')) {
        const { sheet } = (await runOoxmlJobInProcess({ handler: 'xlsx.grid', buffer, args: { sheet: s.name, locale: 'nl' } })).result;
        for (const c of sheet.cells) out.set(`${s.name}!${String.fromCharCode(64 + c.c)}${c.r}`, c.text);
    }
    return out;
}

/** "Sheet part!A1" -> the cell element's exact XML. */
async function cellXml(buffer) {
    const pkg = await openPackage(buffer);
    const out = new Map();
    for (const part of pkg.partNames().filter((p) => p.startsWith('xl/worksheets/') && p.endsWith('.xml'))) {
        const text = pkg.readText(part);
        walkXml(text, { close: (el) => { if (el.depth === 3 && el.local === 'c') out.set(`${part}!${attributeValue(el, 'r')}`, text.slice(el.span.start, el.span.end)); } });
    }
    return out;
}

/** The keys whose value differs between two maps (either side missing counts). */
function differing(before, after) {
    const keys = new Set([...before.keys(), ...after.keys()]);
    return [...keys].filter((k) => before.get(k) !== after.get(k)).sort();
}

test('the quarterly overview: three customers set to a text, every other cell shows and stores exactly what it did', async () => {
    const before = await quarterXlsx();
    const { buffer, result } = await edited(before, [{ op: 'set_cells', sheet: 'Q3', cells: { C2: 'Installatie', C3: 'Installatie', C4: 'Installatie' } }]);
    assert.deepEqual(differing(await shown(before), await shown(buffer)), ['Q3!C2', 'Q3!C3', 'Q3!C4']);
    const s1 = 'xl/worksheets/sheet1.xml';
    assert.deepEqual(differing(await cellXml(before), await cellXml(buffer)), [`${s1}!C2`, `${s1}!C3`, `${s1}!C4`]);
    assert.deepEqual(result.changed, ["'Q3'!C2", "'Q3'!C3", "'Q3'!C4"], 'no moved results reported');
    const again = (await shown(buffer)).get('Q3!F2');
    assert.equal(again, '238,29', 'the VAT keeps the value the file stored');
});

test('the quarterly overview: an amount changed, only its VAT, total and the totals row follow', async () => {
    const before = await quarterXlsx();
    const { buffer } = await edited(before, [{ op: 'set_cells', sheet: 'Q3', cells: { E3: 1000 } }]);
    assert.deepEqual(differing(await shown(before), await shown(buffer)), ['Q3!E3', 'Q3!E42', 'Q3!F3', 'Q3!F42', 'Q3!G3', 'Q3!G42']);
    const s1 = 'xl/worksheets/sheet1.xml';
    assert.deepEqual(differing(await cellXml(before), await cellXml(buffer)), ['E3', 'E42', 'F3', 'F42', 'G3', 'G42'].map((a) => `${s1}!${a}`));
});

/** Number formats of every common kind, stored results rounded the way some programs write them, a shared formula and a second sheet. */
async function mixedBook() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.getRow(1).values = ['Item', 'Amount', 'Third', 'Share', 'Date', 'Paid', 'Label'];
    const rows = [['Pens', 10, 'D2'], ['Tape', 20.5, 'D3'], ['Glue', 7.25, 'D4']];
    rows.forEach(([item, amount], i) => {
        const r = i + 2;
        ws.getCell(`A${r}`).value = item;
        ws.getCell(`B${r}`).value = amount;
        ws.getCell(`B${r}`).numFmt = '"€ "#,##0.00';
        ws.getCell(`C${r}`).value = { formula: `B${r}/3`, result: Math.round((amount / 3) * 100) / 100 };
        ws.getCell(`D${r}`).value = r === 2 ? { formula: 'B2/SUM($B$2:$B$4)', result: 0.27, shareType: 'shared', ref: 'D2:D4' } : { sharedFormula: 'D2', result: r === 3 ? 0.54 : 0.19 };
        ws.getCell(`D${r}`).numFmt = '0.0%';
        ws.getCell(`E${r}`).value = new Date(Date.UTC(2026, 6, r));
        ws.getCell(`E${r}`).numFmt = 'dd-mm-yyyy';
        ws.getCell(`F${r}`).value = { formula: `B${r}>15`, result: amount > 15 };
        ws.getCell(`G${r}`).value = { formula: `A${r}&" ("&B${r}&")"`, result: `${item} (${amount})` };
    });
    ws.getCell('B5').value = { formula: 'SUM(B2:B4)', result: 37.75 };
    ws.getCell('B5').numFmt = '#,##0.0';
    ws.getCell('C5').value = { formula: 'XIRR(B2:B4,E2:E4)', result: 0.123 };
    ws.getCell('B7').value = 1532.4266666666667;
    const sum = wb.addWorksheet('Summary sheet');
    sum.getCell('A1').value = { formula: 'Data!B5*1.21', result: 45.68 };
    sum.getCell('A2').value = { formula: 'Data!B7/7', result: 218.92 };
    sum.getCell('A3').value = { formula: 'TODAY()', result: 46000 };
    sum.getCell('A3').numFmt = 'dd-mm-yyyy';
    sum.getCell('A4').value = 'note';
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('mixed formats: a text written next to the data changes nothing else, on either sheet', async () => {
    const before = await mixedBook();
    const { buffer } = await edited(before, [{ op: 'set_cells', sheet: 'Data', cells: { H2: 'checked', A3: 'Tape roll' } }]);
    assert.deepEqual(differing(await shown(before), await shown(buffer)), ['Data!A3', 'Data!G3', 'Data!H2'], 'only the written cells and the label that reads A3');
    const bytes = differing(await cellXml(before), await cellXml(buffer));
    assert.deepEqual(bytes, ['xl/worksheets/sheet1.xml!A3', 'xl/worksheets/sheet1.xml!G3', 'xl/worksheets/sheet1.xml!H2']);
});

test('mixed formats: an amount changed, the formulas that read it follow across sheets, the rest keeps its stored value', async () => {
    const before = await mixedBook();
    const { buffer } = await edited(before, [{ op: 'set_cells', sheet: 'Data', cells: { B3: 30 } }]);
    const moved = differing(await shown(before), await shown(buffer));
    assert.deepEqual(moved, ['Data!B3', 'Data!B5', 'Data!C3', 'Data!C5', 'Data!D2', 'Data!D3', 'Data!D4', 'Data!G3', 'Summary sheet!A1']);
    const after = await shown(buffer);
    assert.equal(after.get('Data!C2'), '3,33', 'a rounded result that does not read B3 stays');
    assert.equal(after.get('Summary sheet!A2'), '218,92', 'on the other sheet too');
    const xml = await cellXml(buffer);
    assert.ok(!xml.get('xl/worksheets/sheet1.xml!C5').includes('<v>'), 'a formula that reads B3 and cannot be computed keeps no stale result');
});
