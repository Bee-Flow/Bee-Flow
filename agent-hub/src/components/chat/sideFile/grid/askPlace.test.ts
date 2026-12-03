import { describe, expect, it } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import { askPlace, ASK_BOX } from './askPlace';
import { MAX_ROW } from './cellRefs';
import { geometryOf, HEADER_H, ROWNUM_W } from './gridLayout';

/**
 * Where the "ask" button of the grid goes: beside the selection (below, right, above, left) only where it covers no
 * selected cell and no cell with something in it; otherwise in the column-letter row above the sheet, next to the
 * selection, where it covers no cell at all.
 */
const META: GridWindow = {
    sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 41, columns: 7 }, frozen: { rows: 1, columns: 0 },
    columns: [], defaultWidth: 96, merges: [], styles: [], from: 1, to: 100, rows: [],
};
const g = geometryOf(META);
const fullUpTo = (rows: number, cols: number) => (row: number, col: number) => row <= rows && col <= cols;

describe('askPlace', () => {
    it('below the selection when the cells there are empty', () => {
        const place = askPlace(g, { top: 2, left: 4, bottom: 4, right: 4 }, fullUpTo(4, 7));
        expect(place.where).toBe('below');
        expect(place.top).toBe(HEADER_H + g.top(5) + 4);
    });

    it('a selection inside a filled table: never over the data, so in the column-letter row next to it', () => {
        const place = askPlace(g, { top: 2, left: 4, bottom: 4, right: 4 }, fullUpTo(41, 7));
        expect(place.where).toBe('header');
        expect(place.top).toBe(0);
        const edge = (g.lefts[4] ?? 0) + (g.widths[4] ?? 0);
        expect(place.left).toBe(edge - ASK_BOX.w);
    });

    it('right of the selection when that side is empty', () => {
        const place = askPlace(g, { top: 2, left: 7, bottom: 41, right: 7 }, fullUpTo(42, 7));
        expect(place.where).toBe('right');
        expect(place.left).toBe((g.lefts[7] ?? 0) + (g.widths[7] ?? 0) + 6);
    });

    it('a whole column: in the column-letter row, never left of the row numbers or past the grid', () => {
        const place = askPlace(g, { top: 1, left: 1, bottom: MAX_ROW, right: 1 }, fullUpTo(41, 7));
        expect(place.where).toBe('header');
        expect(place.left).toBeGreaterThanOrEqual(ROWNUM_W);
        expect(place.left + ASK_BOX.w).toBeLessThanOrEqual(g.totalWidth);
    });
});
