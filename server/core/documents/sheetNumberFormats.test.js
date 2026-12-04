// @typecheck
'use strict';

/**
 * A workbook's number format codes → the number formats of a spreadsheet
 * document (core/documents/sheetNumberFormats.mts), and a per-cell grid of
 * them packed into ranges.
 *
 * Run: cd server && node --test core/documents/sheetNumberFormats.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { formatFromExcelCode, formatRangesOf } = require('./sheetNumberFormats.mts');

test('percentages', () => {
    assert.deepStrictEqual(formatFromExcelCode('0%'), { type: 'percent', decimals: 0 });
    assert.deepStrictEqual(formatFromExcelCode('0.00%'), { type: 'percent', decimals: 2 });
});

test('numbers with and without thousands separator', () => {
    assert.deepStrictEqual(formatFromExcelCode('#,##0'), { type: 'integer' });
    assert.deepStrictEqual(formatFromExcelCode('#,##0.00'), { type: 'decimal', decimals: 2 });
    assert.deepStrictEqual(formatFromExcelCode('0.00'), { type: 'decimal', decimals: 2, grouping: false });
    assert.deepStrictEqual(formatFromExcelCode('0'), { type: 'integer', grouping: false });
    assert.deepStrictEqual(formatFromExcelCode('#,##0.00;[Red]-#,##0.00'), { type: 'decimal', decimals: 2, negativeRed: true });
    assert.deepStrictEqual(formatFromExcelCode('#,##0.00;[Red](#,##0.00)'), { type: 'decimal', decimals: 2, negativeRed: true });
});

test('euro amounts as Excel writes them in Dutch and English', () => {
    const euro = { type: 'currency', currency: 'EUR', decimals: 2 };
    assert.deepStrictEqual(formatFromExcelCode('[$€-413] #,##0.00'), euro);
    assert.deepStrictEqual(formatFromExcelCode('"€"\\ #,##0.00'), euro);
    assert.deepStrictEqual(formatFromExcelCode('€ #,##0.00'), euro);
    assert.deepStrictEqual(formatFromExcelCode('#,##0.00 [$€-1]'), euro);
    assert.deepStrictEqual(formatFromExcelCode('"€"\\ #,##0.00;[Red]"€"\\ \\-#,##0.00'), { ...euro, negativeRed: true });
    assert.deepStrictEqual(formatFromExcelCode('_-[$€-413]\\ * #,##0.00_-;_-[$€-413]\\ * #,##0.00\\-;_-[$€-413]\\ * "-"??_-;_-@_-'), euro);
    assert.deepStrictEqual(formatFromExcelCode('[$$-409]#,##0'), { type: 'currency', currency: 'USD', decimals: 0 });
    assert.deepStrictEqual(formatFromExcelCode('£#,##0.00'), { type: 'currency', currency: 'GBP', decimals: 2 });
});

test('dates', () => {
    for (const code of ['m/d/yy', 'dd-mm-yyyy', 'd-mmm-yy', 'yyyy-mm-dd', '[$-413]d mmmm yyyy']) {
        assert.deepStrictEqual(formatFromExcelCode(code), { type: 'date' }, code);
    }
});

test('General, text and unknown codes stay unformatted', () => {
    for (const code of ['General', '@', '', '0.00E+00', '# ?/?', '0.0 "kg"', 'h:mm', '[h]:mm:ss', '[$€-413] General', undefined]) {
        assert.strictEqual(formatFromExcelCode(code), null, String(code));
    }
});

test('a grid of formats becomes few ranges: columns first, then side by side', () => {
    const p = { type: /** @type {const} */ ('percent'), decimals: 2 };
    const e = { type: /** @type {const} */ ('currency'), currency: 'EUR', decimals: 2 };
    const grid = [
        [null, null, null],
        [e, e, p],
        [e, e, p],
        [e, e, null],
        [null, null, p],
    ];
    assert.deepStrictEqual(formatRangesOf(grid), [
        { range: 'A2:B4', format: e },
        { range: 'C2:C3', format: p },
        { range: 'C5', format: p },
    ]);
    assert.deepStrictEqual(formatRangesOf([[null]]), []);
});
