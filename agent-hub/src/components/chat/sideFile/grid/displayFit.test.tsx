import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import { fitForDisplay, MAX_FIT_PX, MAX_TEXT_FIT_PX } from './displayFit';
import { cellsByRow, geometryOf } from './gridLayout';
import { GridHarness, gridCell } from './SheetGrid.testkit';

/**
 * Looking at a workbook never shows "####" for a date or an amount that would fit a wider column: the grid draws that
 * column wider (up to a cap), and a header that does not fit its column wraps to a second line before it is cut.
 * Only what the panel draws changes; the file is never touched.
 */
const WINDOW: GridWindow = {
    sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 3, columns: 4 }, frozen: { rows: 1, columns: 0 },
    columns: [{ column: 1, width: 50 }, { column: 3, width: 60 }], defaultWidth: 80, merges: [], styles: [], from: 1, to: 100,
    rows: [
        { row: 1, cells: [{ column: 1, text: 'Datum' }, { column: 2, text: 'Omschrijving van het werk' }, { column: 3, text: 'Bedrag excl. btw' }, { column: 4, text: 'Klant' }] },
        { row: 2, cells: [{ column: 1, text: '01-07-2026' }, { column: 2, text: 'Groepenkast' }, { column: 3, text: '€ 1.134,70' }, { column: 4, text: 'Garage' }] },
        { row: 3, cells: [{ column: 1, text: '03-07-2026' }, { column: 2, text: 'Keuring' }, { column: 3, text: '€ 12.345.678.901.234.567.890.123.456.789,25' }, { column: 4, text: 'Fysio' }] },
    ],
};

describe('fitForDisplay', () => {
    it('widens a column whose dates or amounts do not fit, never past the cap; a text column only to its header’s longest word', () => {
        const fit = fitForDisplay(WINDOW, cellsByRow([WINDOW]));
        const g = geometryOf(fit.meta);
        expect(g.widths[1]).toBeGreaterThan(50);
        // A text column is only as wide as the longest word of its header ("Omschrijving"), never its whole text.
        expect(g.widths[2]).toBe(Math.ceil(8 + 12 * 12 * 0.55));
        expect(g.widths[3]).toBe(MAX_FIT_PX);
        expect(WINDOW.columns).toEqual([{ column: 1, width: 50 }, { column: 3, width: 60 }]);
    });

    it('gives a header row whose text is cut two lines; a header that fits keeps one', () => {
        const fit = fitForDisplay(WINDOW, cellsByRow([WINDOW]));
        expect([...fit.wrapRows]).toEqual([1]);
        expect(geometryOf(fit.meta).height(1)).toBe(44);
        const short: GridWindow = { ...WINDOW, rows: [{ row: 1, cells: [{ column: 1, text: 'Nr' }, { column: 2, text: 'Naam' }] }] };
        expect(fitForDisplay(short, cellsByRow([short])).wrapRows.size).toBe(0);
    });
});

describe('a header word longer than its column', () => {
    it('widens the column to the word (a word is never broken), and a cut header still wraps between its words', () => {
        const narrow: GridWindow = {
            ...WINDOW, columns: [{ column: 1, width: 50 }, { column: 2, width: 60 }, { column: 3, width: 60 }],
            rows: [{ row: 1, cells: [{ column: 1, text: 'Datum' }, { column: 2, text: 'Omschrijving' }, { column: 3, text: 'Bedrag excl. btw' }, { column: 4, text: 'Klant' }] }],
        };
        const fit = fitForDisplay(narrow, cellsByRow([narrow]));
        const g = geometryOf(fit.meta);
        expect(g.widths[2]).toBeGreaterThanOrEqual(8 + 12 * 12 * 0.55);
        expect(g.widths[3]).toBeGreaterThanOrEqual(8 + 'excl.'.length * 12 * 0.55);
        expect(g.widths[3]).toBeLessThan(8 + 'Bedrag excl. btw'.length * 12 * 0.55);
        expect([...fit.wrapRows]).toEqual([1]);
    });
});

describe('a text cut by the cell beside it', () => {
    const textPx = (text: string) => Math.ceil(8 + text.length * 12 * 0.55);
    const sheet: GridWindow = {
        sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 3, columns: 5 }, frozen: null,
        columns: [{ column: 5, width: 60 }], defaultWidth: 80, merges: [], styles: [], from: 1, to: 100,
        rows: [
            { row: 2, cells: [{ column: 1, text: '1' }, { column: 2, text: 'Groepenkast vervangen' }, { column: 3, text: 'Garage Verhoeven' }, { column: 4, text: '€ 100' }, { column: 5, text: 'Installatie' }, { column: 6, text: 'x' }] },
            { row: 3, cells: [{ column: 1, text: '2' }, { column: 2, text: 'Keuring' }, { column: 3, text: 'x'.repeat(120) }, { column: 4, text: '€ 5' }] },
        ],
    };

    it('widens a column the file gave no width to its longest text (up to a cap), as a fitted column in a spreadsheet', () => {
        const g = geometryOf(fitForDisplay(sheet, cellsByRow([sheet])).meta);
        expect(g.widths[2]).toBe(textPx('Groepenkast vervangen'));
        expect(g.widths[3]).toBe(MAX_TEXT_FIT_PX);
    });

    it('keeps the width the file gives a column, and leaves a text that can run on over an empty neighbour', () => {
        const g = geometryOf(fitForDisplay(sheet, cellsByRow([sheet])).meta);
        expect(g.widths[5]).toBe(60);
        const free: GridWindow = { ...sheet, rows: [{ row: 2, cells: [{ column: 2, text: 'Groepenkast vervangen' }] }] };
        expect(geometryOf(fitForDisplay(free, cellsByRow([free])).meta).widths[2]).toBe(80);
    });
});

describe('SheetGrid draws the fitted columns', () => {
    it('a date in a narrow column shows whole, and the cut header wraps', () => {
        render(<GridHarness window={WINDOW} />);
        expect(gridCell(2, 1)).toHaveTextContent('01-07-2026');
        expect(gridCell(2, 1).textContent).not.toContain('#');
        expect(gridCell(1, 2).querySelector('[data-wrap]')).not.toBeNull();
    });
});
