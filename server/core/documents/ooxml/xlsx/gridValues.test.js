'use strict';
/**
 * core/documents/ooxml/xlsx 'xlsx.grid': what the grid shows is what is really in the workbook.
 * A quarterly overview after "amounts as euro, header frozen, red above 2000, formulas written
 * again" shows every VAT and total value and the totals row (formulas without a stored result
 * are computed), the red cells where the rule says, in the reader's notation; a formula the
 * product cannot compute shows its formula (`pending`), never a blank.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/gridValues.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { runOoxmlJobInProcess } = require('../worker.mts');
const { openPackage } = require('../package.mts');
const { applyXlsxEdits } = require('./edit.mts');
const { gridOfJob } = require('../../preview/gridSource.mts');
const { quarterXlsx, quarterAmounts, QUARTER_ROWS } = require('../../../../testUtils/ooxmlXlsxQuarterFixture');

const grid = async (buffer, args = {}) => (await runOoxmlJobInProcess({ handler: 'xlsx.grid', buffer, args })).result;
const cellAt = (sheet, r, c) => sheet.cells.find((x) => x.r === r && x.c === c);
const RED_FILL = '#FFC7CE';

/** The edits of the user test: euro amounts, a frozen dark header, red above 2000, VAT, totals and the totals row written as formulas. */
function scenario() {
    const cells = {};
    for (let r = QUARTER_ROWS.first; r <= QUARTER_ROWS.last; r += 1) {
        cells[`F${r}`] = { formula: `=E${r}*0.21` };
        cells[`G${r}`] = { formula: `=E${r}+F${r}` };
    }
    for (const c of ['E', 'F', 'G']) cells[`${c}42`] = { formula: `=SUM(${c}2:${c}41)` };
    return [
        { op: 'format_range', sheet: 'Q3', range: 'E2:G42', numberFormat: '"€ "#,##0.00' },
        { op: 'format_range', sheet: 'Q3', range: 'A1:G1', bold: true, fill: '#1F3864', fontColor: '#FFFFFF' },
        { op: 'freeze_panes', sheet: 'Q3', rows: 1 },
        { op: 'add_conditional_format', sheet: 'Q3', range: 'G2:G41', kind: 'cellIs', operator: 'greaterThan', value: 2000 },
        { op: 'set_cells', sheet: 'Q3', cells, replaceFormula: true },
    ];
}

async function edited(buffer, operations) {
    const pkg = await openPackage(buffer);
    const out = applyXlsxEdits(pkg, { operations });
    assert.equal(out.result.ok, true, JSON.stringify(out.result));
    return { buffer: await pkg.toBuffer(), result: out.result };
}

/** The workbook with every stored formula result removed (as a program that does not compute writes it). */
async function withoutResults(buffer) {
    const pkg = await openPackage(buffer);
    const part = 'xl/worksheets/sheet1.xml';
    let text = pkg.readText(part);
    let at = text.indexOf('</f>');
    while (at >= 0) {
        const v = text.indexOf('<v>', at);
        const end = text.indexOf('</v>', at);
        if (v === at + 4 && end > v) text = text.slice(0, v) + text.slice(end + 4);
        at = text.indexOf('</f>', at + 4);
    }
    pkg.replaceText(part, text);
    return pkg.toBuffer();
}

const nl = (n) => `€ ${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

test('after the user-test edits every VAT and total value, the totals row and the red cells show, in Dutch notation', async () => {
    const { buffer } = await edited(await quarterXlsx(), scenario());
    for (const bytes of [buffer, await withoutResults(buffer)]) {
        const sheet = (await grid(bytes, { locale: 'nl' })).sheet;
        const amounts = quarterAmounts();
        let total = 0;
        amounts.forEach((amount, i) => {
            const r = i + QUARTER_ROWS.first;
            const vat = amount * 0.21;
            total += amount + vat;
            assert.equal(cellAt(sheet, r, 5).text, nl(amount), `E${r}`);
            assert.equal(cellAt(sheet, r, 6).text, nl(vat), `F${r}`);
            assert.equal(cellAt(sheet, r, 7).text, nl(amount + vat), `G${r}`);
            assert.equal(cellAt(sheet, r, 7).fill === RED_FILL, amount + vat > 2000, `G${r} red only above 2000`);
            assert.equal(cellAt(sheet, r, 6).pending, undefined);
        });
        assert.equal(cellAt(sheet, 42, 7).text, nl(total));
        assert.equal(cellAt(sheet, 42, 5).text, nl(amounts.reduce((a, b) => a + b, 0)));
        assert.equal(cellAt(sheet, 2, 1).text, '01-07-2026', 'the short date of the language');
        assert.equal(cellAt(sheet, 1, 1).fill, '#1F3864');
        assert.deepEqual(sheet.frozen, { rows: 1, cols: 0 });
    }
});

test('English notation for an English reader; without a language the old en-US form', async () => {
    const { buffer } = await edited(await quarterXlsx(), scenario());
    const en = (await grid(buffer, { locale: 'en-GB' })).sheet;
    assert.equal(cellAt(en, 2, 5).text, '€ 1,134.70');
    assert.equal(cellAt(en, 2, 1).text, '01/07/2026');
    const plain = (await grid(buffer)).sheet;
    assert.equal(cellAt(plain, 2, 5).text, '€ 1,134.70');
});

async function oddities() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.getCell('A1').value = 1532.4266666666667;
    ws.getCell('A2').value = true;
    ws.getCell('A3').value = { formula: 'XIRR(B1:B3,C1:C3)' };
    ws.getCell('A4').value = { formula: 'A3*2' };
    ws.getCell('A5').value = { formula: '1/0' };
    ws.getCell('A6').value = { formula: 'A1/3' };
    ws.getCell('B1').value = 0.000012345;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('a formula the product cannot compute shows its formula as pending, never a blank; General numbers as Excel rounds them', async () => {
    const sheet = (await grid(await oddities(), { locale: 'nl' })).sheet;
    assert.equal(cellAt(sheet, 1, 1).text, '1532,426667');
    assert.equal(cellAt(sheet, 2, 1).text, 'WAAR');
    assert.deepEqual([cellAt(sheet, 3, 1).text, cellAt(sheet, 3, 1).pending], ['=XIRR(B1:B3,C1:C3)', true]);
    assert.deepEqual([cellAt(sheet, 4, 1).text, cellAt(sheet, 4, 1).pending], ['=A3*2', true], 'a formula reading one that cannot be computed');
    assert.equal(cellAt(sheet, 5, 1).text, '#DEEL/0!');
    assert.equal(cellAt(sheet, 6, 1).text, '510,8088889');
    assert.equal(cellAt(sheet, 1, 2).text, '0,000012345');
});

async function looks() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Looks');
    [5, 10, 15, 20, 25, 30].forEach((n, i) => {
        ws.getCell(`A${i + 1}`).value = n;
        ws.getCell(`B${i + 1}`).value = n;
        ws.getCell(`C${i + 1}`).value = n;
        ws.getCell(`D${i + 1}`).value = n;
        ws.getCell(`E${i + 1}`).value = { formula: `A${i + 1}*2` };
    });
    ws.addConditionalFormatting({ ref: 'A1:A6', rules: [{ type: 'colorScale', priority: 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: 'FF000000' }] }] });
    ws.addConditionalFormatting({ ref: 'B1:B6', rules: [{ type: 'colorScale', priority: 2, cfvo: [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }], color: [{ argb: 'FFFF0000' }, { argb: 'FFFFFF00' }, { argb: 'FF00FF00' }] }] });
    ws.addConditionalFormatting({ ref: 'C1:C6', rules: [{ type: 'dataBar', priority: 3, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } }] });
    ws.addConditionalFormatting({ ref: 'D1:D6', rules: [{ type: 'top10', priority: 4, rank: 2, style: { font: { bold: true } } }] });
    ws.addConditionalFormatting({ ref: 'E1:E6', rules: [{ type: 'aboveAverage', priority: 5, aboveAverage: true, style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FF00B050' } } } }] });
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('colour scales, data bars, top and above-average rules are drawn, computed formula values included', async () => {
    const sheet = (await grid(await looks(), { locale: 'nl' })).sheet;
    assert.equal(cellAt(sheet, 1, 1).fill, '#FFFFFF');
    assert.equal(cellAt(sheet, 6, 1).fill, '#000000');
    assert.equal(cellAt(sheet, 3, 1).fill, '#999999', '15 is 40 % of the way from 5 to 30');
    assert.equal(cellAt(sheet, 1, 2).fill, '#FF0000');
    assert.equal(cellAt(sheet, 6, 2).fill, '#00FF00');
    assert.deepEqual(cellAt(sheet, 1, 3).bar, { width: 0.1, color: '#638EC6' });
    assert.deepEqual(cellAt(sheet, 6, 3).bar, { width: 0.9, color: '#638EC6' });
    assert.deepEqual([4, 5, 6].map((r) => cellAt(sheet, r, 4).bold ?? false), [false, true, true]);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((r) => cellAt(sheet, r, 5).fill ?? null), [null, null, null, '#00B050', '#00B050', '#00B050']);
    assert.equal(cellAt(sheet, 6, 5).text, '60');
});

test('the wire grid of the quarterly overview stays compact (styles once, cells by index)', async () => {
    const { buffer } = await edited(await quarterXlsx(), scenario());
    const wire = gridOfJob(await grid(buffer, { locale: 'nl' }));
    const size = JSON.stringify(wire).length;
    assert.ok(size < 16_000, `wire grid is ${size} characters`);
    assert.ok(wire.styles.length <= 8, `${wire.styles.length} styles`);
});
