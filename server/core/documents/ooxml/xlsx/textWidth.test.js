// @typecheck
/**
 * The width estimate behind autofit_columns and the fit facts (./textWidth.mts, ./columnFit.mts). Replay: a quarter
 * overview fitted with autofit_columns got column C 28.35 wide (198 px) for "Tandartspraktijk Mondzorg Noord", which
 * Calibri 11 pt sets at 203 px, and column D 9.9 (69 px) for "Onderhoud" (68 px): both cut, while the result said every
 * value fits. The text's real Calibri width plus Excel's 5 px cell padding must fit the width written, and a column left
 * narrower must be named as cut.
 *
 * Run: cd server && node --test core/documents/ooxml/xlsx/textWidth.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { officeKit } = require('../../../../testUtils/officeToolKit');
const { textWidth } = require('./textWidth.mts');
const { columnPx } = require('./gridView.mts');

/** Calibri advance widths (of 2048) of the letters of the two cut values. */
const CALIBRI = { T: 998, a: 981, n: 1076, d: 1076, r: 714, t: 686, s: 801, p: 1076, k: 931, i: 470, j: 490, ' ': 463, M: 1751, o: 1080, z: 809, g: 964, N: 1322, O: 1356, e: 1019, h: 1076, u: 1076 };
/** The pixels Calibri 11 pt (14.667 px) needs for a text, plus Excel's cell padding. */
const neededPx = (/** @type {string} */ text) => [...text].reduce((sum, ch) => sum + /** @type {Record<string, number>} */ (CALIBRI)[ch], 0) / 2048 * (11 * 96 / 72) + 5;

const LONG = 'Tandartspraktijk Mondzorg Noord';

async function overview() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Q3');
    ws.addRow(['Datum', 'Omschrijving', 'Klant', 'Categorie', 'Bedrag excl. btw', 'Btw', 'Totaal']);
    const rows = [['Groepenkast vervangen', 'Garage Veluwe', 'Materiaal', 1134.7], ['Jaarlijkse keuring', LONG, 'Onderhoud', 1836.77], ['Storing meterkast', 'Familie Smit', 'Storing', 1855.27]];
    rows.forEach(([what, who, kind, amount], n) => ws.addRow([new Date(Date.UTC(2026, 6, n + 1)), what, who, kind, amount, Number(amount) * 0.21, Number(amount) * 1.21]));
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test('a value is never measured narrower than Calibri sets it', () => {
    for (const text of [LONG, 'Onderhoud']) assert.ok(textWidth(text, 1) * 7 >= neededPx(text) - 5 - 0.01, `${text}: ${textWidth(text, 1) * 7} px`);
});

test('replay: after autofit, columns C and D are as wide as Calibri needs; a narrower width is named as cut', async () => {
    const kit = officeKit();
    const turn = kit.turn([{ role: 'user', attachments: [kit.upload('Kwartaaloverzicht.xlsx', await overview())] }]);
    const fitted = /** @type {any} */ (await kit.edit(turn, { operations: [
        { op: 'format_range', range: 'Q3!E2:G4', numberFormat: '€ #,##0.00;-€ #,##0.00' },
        { op: 'format_range', range: 'Q3!A1:G1', bold: true, wrap: true },
        { op: 'autofit_columns', sheet: 'Q3' },
    ] }));
    assert.equal(fitted.error, undefined, fitted.error);
    assert.deepEqual(fitted.warnings.filter((/** @type {string} */ w) => w.includes('cut')), []);
    const sheet = (await new ExcelJS.Workbook().xlsx.load(/** @type {any} */ (kit.bytesOf(fitted.file)))).getWorksheet('Q3');
    for (const [col, text] of [[3, LONG], [4, 'Onderhoud']]) {
        const width = /** @type {number} */ (sheet?.getColumn(/** @type {number} */ (col)).width);
        assert.ok(columnPx(width, 7) >= neededPx(/** @type {string} */ (text)), `column ${col} is ${width} wide (${columnPx(width, 7)} px); "${text}" needs ${neededPx(/** @type {string} */ (text)).toFixed(1)} px`);
    }
    const next = kit.nextTurn(turn);
    const narrow = /** @type {any} */ (await kit.edit(next, { operations: [{ op: 'set_column_width', sheet: 'Q3', columns: 'C', width: 28.35 }] }));
    assert.match(JSON.stringify(narrow.warnings), /column C is 28\.4 wide; \\"Tandartspraktijk Mondzorg Noord\\" \(C3\) needs about 30\.\d, so it is cut off\./);
});
