// Number formats of a spreadsheet document (sheetFormat.mjs): how a number is
// shown per locale, the stored list read defensively, ranges set and cleared.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSheetFormat, cleanTabFormats, formatCellValue, formatLookup, withRangeFormat } from './sheetFormat.mjs';

// Intl writes a narrow no-break space in some locales; compare on plain spaces.
const show = (value, format, locale) => {
    const out = formatCellValue(value, format, locale);
    return out && { ...out, text: out.text.replace(/[  ]/g, ' ') };
};

describe('formatCellValue', () => {
    test('a margin as a percentage with two decimals, nl and en', () => {
        assert.deepEqual(show(0.1655172414, { type: 'percent', decimals: 2 }, 'nl'), { text: '16,55%', negative: false });
        assert.deepEqual(show(0.1655172414, { type: 'percent', decimals: 2 }, 'en'), { text: '16.55%', negative: false });
        assert.deepEqual(show(0.5, { type: 'percent' }, 'nl'), { text: '50%', negative: false });
    });

    test('euros with grouping and two decimals; a negative amount is marked', () => {
        assert.deepEqual(show(1234.5, { type: 'currency', currency: 'EUR' }, 'nl'), { text: '€ 1.234,50', negative: false });
        assert.deepEqual(show(1234.5, { type: 'currency', currency: 'EUR' }, 'en'), { text: '€1,234.50', negative: false });
        const neg = show(-12.5, { type: 'currency', currency: 'EUR', negativeRed: true }, 'nl');
        assert.equal(neg.negative, true);
        assert.match(neg.text, /12,50/);
        assert.match(neg.text, /-/);
    });

    test('fixed decimals, thousands separator on or off', () => {
        assert.equal(show(1234567.891, { type: 'decimal' }, 'nl').text, '1.234.567,89');
        assert.equal(show(1234567.891, { type: 'decimal', decimals: 1 }, 'en').text, '1,234,567.9');
        assert.equal(show(1234567.891, { type: 'decimal', grouping: false }, 'en').text, '1234567.89');
        assert.equal(show(1234.6, { type: 'integer' }, 'nl').text, '1.235');
    });

    test('a number that rounds to zero is not negative', () => {
        const out = show(-0.001, { type: 'decimal', decimals: 2, negativeRed: true }, 'en');
        assert.deepEqual(out, { text: '0.00', negative: false });
    });

    test('dates from ISO text or a serial, in the sheet locale', () => {
        assert.equal(show('2026-01-31', { type: 'date' }, 'nl').text, '31-01-2026');
        assert.equal(show('2026-01-31', { type: 'date' }, 'en').text, '31 Jan 2026');
        assert.equal(show(46053, { type: 'date' }, 'nl').text, '31-01-2026');
    });

    test('text, booleans, no format: null (the cell shows what it showed)', () => {
        assert.equal(formatCellValue('hello', { type: 'percent' }, 'nl'), null);
        assert.equal(formatCellValue(true, { type: 'decimal' }, 'nl'), null);
        assert.equal(formatCellValue(0.5, null, 'nl'), null);
        assert.equal(formatCellValue('soon', { type: 'date' }, 'nl'), null);
    });

    test('an unknown currency code does not throw', () => {
        assert.doesNotThrow(() => formatCellValue(5, { type: 'currency', currency: 'ZZZ' }, 'en'));
    });
});

describe('stored formats', () => {
    test('a sheet without formats: an empty list', () => {
        assert.deepEqual(cleanTabFormats(undefined), []);
        assert.deepEqual(cleanTabFormats({ A1: 'x' }), []);
    });

    test('bad entries are dropped, bad formats read as none', () => {
        const list = cleanTabFormats([
            { range: 'c2:c9', format: { type: 'percent', decimals: 2, extra: 1 } },
            { range: 'AA1', format: { type: 'percent' } },
            { range: 'B1:B3000', format: { type: 'percent' } },
            { range: 'D4', format: { type: 'nonsense' } },
            'junk',
        ]);
        assert.deepEqual(list, [
            { range: 'C2:C9', format: { type: 'percent', decimals: 2 } },
            { range: 'D4', format: null },
        ]);
    });

    test('cleanSheetFormat keeps only what it knows', () => {
        assert.deepEqual(cleanSheetFormat({ type: 'currency', currency: 'usd', decimals: 9, negativeRed: true }), { type: 'currency', currency: 'USD', decimals: 6, negativeRed: true });
        assert.deepEqual(cleanSheetFormat({ type: 'currency' }), { type: 'currency', currency: 'EUR' });
        assert.deepEqual(cleanSheetFormat({ type: 'date', decimals: 2, negativeRed: true }), { type: 'date' });
        assert.equal(cleanSheetFormat({ type: 'x' }), null);
    });

    test('a later range wins; a covered one goes; clearing removes', () => {
        let list = withRangeFormat([], 'B2:B10', { type: 'decimal' });
        list = withRangeFormat(list, 'B5', { type: 'percent' });
        const at = formatLookup(list);
        assert.deepEqual(at('B4'), { type: 'decimal' });
        assert.deepEqual(at('B5'), { type: 'percent' });
        assert.equal(at('C5'), null);
        list = withRangeFormat(list, 'B1:B20', { type: 'integer' });
        assert.deepEqual(list, [{ range: 'B1:B20', format: { type: 'integer' } }]);
        assert.deepEqual(withRangeFormat(list, 'B1:B20', null), []);
        const partly = withRangeFormat(list, 'B3', null);
        assert.equal(formatLookup(partly)('B3'), null);
        assert.equal(withRangeFormat(list, 'nope', null), null);
    });
});
