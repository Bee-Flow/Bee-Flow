'use strict';
/**
 * core/documents/ooxml/xlsx/cachedResults.mts through office edits: a formula an edit writes,
 * and every formula on a sheet whose inputs it changed, gets the result the product computes as
 * its stored value (number, text, TRUE/FALSE, error); one the product cannot compute keeps none;
 * the workbook asks Excel to recalculate on opening. The edit's `changed` refs are the touched
 * ranges and the moved results, in sheet order.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/cachedResults.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const { editAndCheck } = require('./xlsx.testkit');
const { orderedRefs } = require('./editReview.mts');
const { quarterXlsx } = require('../../../../testUtils/ooxmlXlsxQuarterFixture');

const SHEET1 = 'xl/worksheets/sheet1.xml';
const cellXml = (text, address) => {
    const start = text.indexOf(`<c r="${address}"`);
    return start < 0 ? '' : text.slice(start, text.indexOf('</c>', start) + 4);
};

async function twoSheets() {
    const wb = new ExcelJS.Workbook();
    const a = wb.addWorksheet('Input');
    a.getCell('A1').value = 10;
    a.getCell('A2').value = 'x';
    const b = wb.addWorksheet('Out sheet');
    b.getCell('A1').value = { formula: 'Input!A1*2', result: 20 };
    b.getCell('A2').value = { formula: 'XIRR(Input!A1:A2,Input!B1:B2)', result: 0.1 };
    b.getCell('A3').value = { formula: 'Input!A2&"!"', result: 'x!' };
    b.getCell('A4').value = { formula: 'Input!A1>5', result: true };
    b.getCell('A5').value = { formula: 'Input!A1/0', result: { error: '#DIV/0!' } };
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('a sheet that reads a changed one: computed results stored with their type, an uncomputable one left without', async () => {
    const { after, result } = await editAndCheck(await twoSheets(), [{ op: 'set_cells', sheet: 'Input', cells: { A1: 4, A2: 'y' } }]);
    const out = partText(after, 'xl/worksheets/sheet2.xml');
    assert.equal(cellXml(out, 'A1'), '<c r="A1"><f>Input!A1*2</f><v>8</v></c>');
    assert.equal(cellXml(out, 'A2'), '<c r="A2"><f>XIRR(Input!A1:A2,Input!B1:B2)</f></c>', 'no stored result: an office suite computes it');
    assert.equal(cellXml(out, 'A3'), '<c r="A3" t="str"><f>Input!A2&amp;&quot;!&quot;</f><v>y!</v></c>');
    assert.equal(cellXml(out, 'A4'), '<c r="A4" t="b"><f>Input!A1&gt;5</f><v>0</v></c>');
    assert.equal(cellXml(out, 'A5'), '<c r="A5" t="e"><f>Input!A1/0</f><v>#DIV/0!</v></c>');
    assert.ok(partText(after, 'xl/workbook.xml').includes('fullCalcOnLoad="1"'));
    assert.deepEqual(result.changed, ['Input!A1', 'Input!A2', "'Out sheet'!A1", "'Out sheet'!A3", "'Out sheet'!A4"], 'the moved results, in tab order');
});

test('editing an input of the quarterly overview: VAT, total and the totals row follow, reported top to bottom', async () => {
    // The fixture's stored results are rounded to cents; a first edit stores the exact ones.
    const { after: exact } = await editAndCheck(await quarterXlsx(), [{ op: 'set_cells', sheet: 'Q3', cells: { E2: 1134.7 } }]);
    const { after, result } = await editAndCheck(exact, [
        { op: 'freeze_panes', sheet: 'Q3', rows: 1 },
        { op: 'set_cells', sheet: 'Q3', cells: { E3: 1000 } },
        { op: 'format_range', sheet: 'Q3', range: 'A1:G1', bold: true },
    ]);
    const text = partText(after, SHEET1);
    assert.equal(cellXml(text, 'F3'), '<c r="F3"><f>E3*0.21</f><v>210</v></c>');
    assert.equal(cellXml(text, 'G3'), '<c r="G3"><f>E3+F3</f><v>1210</v></c>');
    assert.ok(cellXml(text, 'G42').includes('<v>'), 'the totals row keeps a stored result');
    assert.deepEqual(result.changed, ["'Q3'", "'Q3'!A1:G1", "'Q3'!E3", "'Q3'!F3:G3", "'Q3'!E42:G42"], 'the whole sheet first, then the ranges in sheet order');
});

test('ordered refs: tab order, then rows and columns; contained and repeated ranges once; unknown sheets last', async () => {
    const wb = { sheets: [{ name: 'B', index: 0 }, { name: 'A', index: 1 }], definedNames: [] };
    assert.deepEqual(orderedRefs(wb, ['A!C5', 'Gone!A1', 'B!D9', 'A!B2:D9', 'B!A1:A3', 'B!A2', 'B!D9', 'A']), ['B!A1:A3', 'B!D9', 'A', 'A!B2:D9', 'Gone!A1']);
});

test('the cells that follow from the written ones are named in one fact, so the answer can say so', async () => {
    const { after: exact } = await editAndCheck(await quarterXlsx(), [{ op: 'set_cells', sheet: 'Q3', cells: { E2: 1134.7 } }]);
    const { result } = await editAndCheck(exact, [{ op: 'set_cells', sheet: 'Q3', cells: { E3: 1000, E4: 2000 } }]);
    const follows = result.issues.filter((i) => i.kind === 'recalculated');
    assert.deepEqual(follows, [{ ref: "'Q3'!F3:G4", kind: 'recalculated', detail: "'Q3'!F3:G4, 'Q3'!E42:G42 follow from 'Q3'!E3:E4: their values were recalculated." }]);
    const { result: plain } = await editAndCheck(exact, [{ op: 'format_range', sheet: 'Q3', range: 'A1:G1', bold: true }]);
    assert.equal(plain.issues.filter((i) => i.kind === 'recalculated').length, 0, 'nothing follows from a format');
});
