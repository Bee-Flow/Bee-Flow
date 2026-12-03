import { describe, expect, it } from 'vitest';
import type { GridCell, GridWindow } from '@/api/queries/filePreviews';
import { fitNumber, isNumberText, spillOf } from './cellOverflow';
import { geometryOf, mergesOf } from './gridLayout';

/**
 * Text in a narrow column, as a spreadsheet shows it: text runs on over empty cells beside it (left-aligned to the
 * right, right-aligned to the left, centred both ways) up to the next cell with something in it; numbers never run
 * over: a General number too wide is rounded to fit, any other number too wide shows "###".
 */
const META: GridWindow = {
    sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 3, columns: 5 }, frozen: null,
    columns: [], defaultWidth: 60, merges: ['D3:E3'], styles: [{}, { horizontal: 'right' }, { horizontal: 'center' }, { wrap: true }], from: 1, to: 100, rows: [],
};
const g = geometryOf(META);
const merges = mergesOf(META.merges);
const row = (...cells: GridCell[]) => new Map(cells.map((c) => [c.column, c]));
const spill = (cells: Map<number, GridCell>, col: number, r = 1) => spillOf({ g, merges, styles: META.styles, cells, row: r, col });

describe('cellOverflow', () => {
    it('left-aligned text runs on to the right over empty cells, up to the next filled one', () => {
        expect(spill(row({ column: 1, text: 'Omschrijving van het werk' }, { column: 4, text: 'x' }), 1)).toEqual({ left: 0, right: 120 });
        expect(spill(row({ column: 1, text: 'Datum' }, { column: 2, text: 'Omschrijving' }), 1)).toBeNull();
    });

    it('right-aligned text runs to the left, centred text both ways; wrapped text and numbers never', () => {
        expect(spill(row({ column: 3, text: 'Totaal excl.', style: 1 }), 3)).toEqual({ left: 120, right: 0 });
        expect(spill(row({ column: 3, text: 'Kop', style: 2 }, { column: 1, text: 'a' }), 3)).toEqual({ left: 60, right: 60 });
        expect(spill(row({ column: 1, text: 'Lange tekst', style: 3 }), 1)).toBeNull();
        expect(spill(row({ column: 1, text: '1.234.567,89' }), 1)).toBeNull();
    });

    it('a merged block stops the run', () => {
        expect(spill(row({ column: 2, text: 'Notitie bij rij drie' }), 2, 3)).toEqual({ left: 0, right: 60 });
    });

    it('numbers: General rounded to fit, a formatted number too wide is ###, one that fits stays', () => {
        expect(isNumberText('€ 1.134,70')).toBe(true);
        expect(isNumberText('01-07-2026')).toBe(true);
        expect(isNumberText('#DEEL/0!')).toBe(false);
        expect(isNumberText('Q3')).toBe(false);
        expect(fitNumber('238,29', 60, 12)).toBe('238,29');
        expect(fitNumber('2222,4917', 50, 12)).toBe('2222,5');
        expect(fitNumber('1532,426667', 50, 12)).toBe('1532,4');
        expect(fitNumber('-0,000012345', 50, 12)).toBe('-1E-05');
        expect(fitNumber('€ 1.134.567,70', 50, 12)).toBe('######');
        expect(fitNumber('12345678901', 30, 12)).toBe('###');
        // Grouped thousands or two separators are a formatted number, not a General one: it is not rounded.
        expect(fitNumber('1.234.567,5', 50, 12)).toBe('######');
        expect(fitNumber('1,2,3456789', 50, 12)).toBe('######');
    });
});
