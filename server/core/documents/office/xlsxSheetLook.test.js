// @typecheck
/**
 * The look of a chat-built worksheet (xlsxSheetLook.mts) and its styles part (xlsxStyles.mts): A1 ranges, number
 * format codes that hold no language's separators, the style book's indexes and XML, ISO dates as date serials,
 * and the per-cell styles, column widths and conditional formatting a sheet gets.
 *
 * Run: node --test core/documents/office/xlsxSheetLook.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');

const { parseA1Range, rangeText, isoDateSerial, withDateSerials, resolveLook } = require('./xlsxSheetLook.mts');
const { numFmtOf, createStyleBook, colourOf, currencyCode } = require('./xlsxStyles.mts');
const { buildXlsxWorkbook } = require('./xlsxWorkbook');
const { STYLES_XML } = require('./xlsxXml');

test('A1 ranges: cells, one cell, bare columns (their data rows), and refusals', () => {
    assert.deepStrictEqual(parseA1Range('B2:D6', 9), { c0: 1, r0: 1, c1: 3, r1: 5 });
    assert.deepStrictEqual(parseA1Range('$d$6:b2', 9), { c0: 1, r0: 1, c1: 3, r1: 5 });
    assert.deepStrictEqual(parseA1Range('G', 6), { c0: 6, r0: 1, c1: 6, r1: 6 });
    assert.deepStrictEqual(parseA1Range('G:H', 6), { c0: 6, r0: 1, c1: 7, r1: 6 });
    assert.deepStrictEqual(parseA1Range('AA10', 0), { c0: 26, r0: 9, c1: 26, r1: 9 });
    for (const bad of ['', 'G2:H', '2', 'B0', 'B02', 'A:B:C', 'ABCD1', 'B2-B4', 42, null]) assert.strictEqual(parseA1Range(bad, 5), null, String(bad));
    assert.strictEqual(rangeText({ c0: 6, r0: 1, c1: 7, r1: 5 }), 'G2:H6');
    assert.strictEqual(rangeText({ c0: 0, r0: 0, c1: 0, r1: 0 }), 'A1');
});

test('number formats are written the way the file format defines them, never with a language\'s separators', () => {
    assert.deepStrictEqual(numFmtOf({ type: 'currency' }), { code: '"€ "#,##0.00' });
    assert.deepStrictEqual(numFmtOf({ type: 'currency', currency: 'USD', decimals: 0 }), { code: '"$ "#,##0' });
    assert.deepStrictEqual(numFmtOf({ type: 'percent' }), { id: 9 });
    assert.deepStrictEqual(numFmtOf({ type: 'percent', decimals: 1 }), { code: '0.0%' });
    assert.deepStrictEqual(numFmtOf({ type: 'integer' }), { id: 3 });
    assert.deepStrictEqual(numFmtOf({ type: 'decimal' }), { id: 4 });
    assert.deepStrictEqual(numFmtOf({ type: 'decimal', decimals: 3 }), { code: '#,##0.000' });
    assert.deepStrictEqual(numFmtOf({ type: 'date' }), { id: 14 }, 'the opener\'s own short date');
    assert.deepStrictEqual(numFmtOf({ type: 'decimal', grouping: false }), { code: '0.00' });
    assert.deepStrictEqual(numFmtOf({ type: 'integer', negativeRed: true }), { code: '#,##0;[Red]-#,##0' });
    assert.deepStrictEqual(numFmtOf({ type: 'currency', negativeRed: true }), { code: '"€ "#,##0.00;[Red]-"€ "#,##0.00' });
    assert.deepStrictEqual(numFmtOf({ type: 'percent', decimals: 2, negativeRed: true }), { code: '0.00%;[Red]-0.00%' });
    assert.strictEqual(currencyCode(undefined), 'EUR');
    assert.strictEqual(currencyCode('€'), 'EUR');
    assert.strictEqual(currencyCode('gbp'), 'GBP');
    assert.strictEqual(currencyCode('euro'), null);
    assert.strictEqual(colourOf('Red'), 'FFC7CE');
    assert.strictEqual(colourOf('red', true), '9C0006');
    assert.strictEqual(colourOf('#00ff00'), '00FF00');
    assert.strictEqual(colourOf('rood'), null);
});

test('the style book keeps the fixed styles first and writes each combination once', () => {
    const book = createStyleBook();
    assert.strictEqual(book.cellXf({}), 0);
    assert.strictEqual(book.cellXf({ bold: true }), 1, 'the fixed bold header');
    const euro = book.cellXf({ numFmt: numFmtOf({ type: 'currency' }) });
    assert.strictEqual(euro, 3);
    assert.strictEqual(book.cellXf({ numFmt: numFmtOf({ type: 'currency' }) }), euro);
    assert.strictEqual(book.cellXf({ numFmt: { id: 3 } }), 4);
    assert.strictEqual(book.dxf({ fill: 'FFC7CE', font: '9C0006' }), 0);
    assert.strictEqual(book.dxf({ fill: 'FFC7CE', font: '9C0006' }), 0);
    const xml = book.xml();
    assert.match(xml, /<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;€ &quot;#,##0.00"\/><\/numFmts><fonts/);
    assert.match(xml, /<cellXfs count="5">/);
    assert.match(xml, /<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"\/>/);
    assert.match(xml, /<\/cellStyles><dxfs count="1"><dxf><font><color rgb="FF9C0006"\/><\/font><fill><patternFill><bgColor rgb="FFFFC7CE"\/><\/patternFill><\/fill><\/dxf><\/dxfs><\/styleSheet>$/);
    // with nothing added, the same styles as the fixed part
    assert.strictEqual(createStyleBook().xml(), STYLES_XML);
});

test('ISO dates in a date range become date serials; anything else stays as it is', () => {
    assert.strictEqual(isoDateSerial('2026-12-01'), 46357);
    assert.strictEqual(isoDateSerial('1900-03-01'), 61);
    for (const bad of ['2026-02-30', '01-12-2026', '2026-1-01', 'x', 46357]) assert.strictEqual(isoDateSerial(bad), null, String(bad));
    const range = /** @type {any} */ (parseA1Range('B', 2));
    const out = withDateSerials([['Name', 'Date'], ['a', '2026-12-01'], ['b', 'soon']], [{ range, type: 'date' }]);
    assert.deepStrictEqual(out, [['Name', 'Date'], ['a', 46357], ['b', 'soon']]);
});

test('a sheet with a look: styled header, per-cell number formats, widths, conditional rules, in schema order', async () => {
    const matrix = [['Name', 'Hours', 'Revenue'], ['Anna', 88, { formula: 'B2*45' }], ['Bram', 120, { formula: 'B3*45' }]];
    const look = {
        header: true,
        formats: [{ range: /** @type {any} */ (parseA1Range('C', 2)), type: /** @type {const} */ ('currency') }],
        rules: [
            { range: /** @type {any} */ (parseA1Range('B2:B3', 2)), when: /** @type {const} */ ('lessThan'), value: 100, fill: 'FFC7CE', font: '9C0006' },
            { range: /** @type {any} */ (parseA1Range('B2:B3', 2)), when: /** @type {const} */ ('between'), value: 100, value2: 200, fill: 'C6EFCE', font: null },
            { range: /** @type {any} */ (parseA1Range('A2:C3', 2)), when: /** @type {const} */ ('formula'), formula: '=$B2<100', fill: null, font: '9C0006' },
        ],
    };
    const resolved = resolveLook(matrix, look, createStyleBook());
    assert.ok(resolved.styleAt(0, 0) > 2, 'the header style');
    assert.strictEqual(resolved.styleAt(1, 0), 0);
    assert.ok(resolved.styleAt(1, 2) > 2);
    assert.strictEqual(resolved.frozenHeader, true);

    const zip = await JSZip.loadAsync(await buildXlsxWorkbook([{ name: 'S', matrix, look }], { formulas: true }));
    const sheet = await zip.file('xl/worksheets/sheet1.xml')?.async('string') || '';
    const styles = await zip.file('xl/styles.xml')?.async('string') || '';
    assert.match(sheet, /<\/sheetViews><cols><col min="1" max="1" width="\d+" customWidth="1"\/>.*<\/cols><sheetData>/);
    assert.match(sheet, /<c r="A1" s="3" t="inlineStr">/);
    assert.match(sheet, /<c r="C2" s="4"><f>B2\*45<\/f><\/c>/);
    assert.match(sheet, /<c r="B2"><v>88<\/v><\/c>/);
    assert.match(sheet, /<\/sheetData><conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>100<\/formula><\/cfRule><\/conditionalFormatting>/);
    assert.match(sheet, /operator="between"><formula>100<\/formula><formula>200<\/formula>/);
    assert.match(sheet, /<conditionalFormatting sqref="A2:C3"><cfRule type="expression" dxfId="2" priority="3"><formula>\$B2&lt;100<\/formula>/);
    assert.match(styles, /<dxfs count="3">/);
    assert.match(styles, /<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"\/>/);
    assert.match(styles, /<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"\/>/);
});

test('a workbook without a look stays the minimal package; one with only `style` keeps the fixed styles', async () => {
    const plain = await JSZip.loadAsync(await buildXlsxWorkbook([{ name: 'S', matrix: [['a'], [1]] }]));
    assert.strictEqual(plain.file('xl/styles.xml'), null);
    const styled = await JSZip.loadAsync(await buildXlsxWorkbook([{ name: 'S', matrix: [['a'], [1]], style: { header: true } }]));
    assert.strictEqual(await styled.file('xl/styles.xml')?.async('string'), STYLES_XML);
});
