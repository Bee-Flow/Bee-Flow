import { describe, expect, it } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import { cellCss, geometryOf, heightsByRow, HEADER_H, ROW_H, visibleRows } from './gridLayout';

/**
 * How a workbook's cells look in the panel's grid (pure): fonts and sizes, underline and strike, indent,
 * borders, data bars; and rows of their own height (a tall title row, a hidden row) in the geometry.
 */
const META: Omit<GridWindow, 'from' | 'to' | 'rows'> = {
    sheets: [{ name: 'Data' }], sheet: 'Data', size: { rows: 50, columns: 3 }, frozen: { rows: 1, columns: 0 },
    columns: [], merges: [], styles: [], defaultHeight: 20, heights: { 1: 40, 3: 0 },
};

describe('cellCss', () => {
    it('draws the font, size, underline with strike, indent and the borders of the workbook', () => {
        const css = cellCss({ font: 'Georgia', size: 22, underline: true, strike: true, indent: 2, border: { bottom: 'medium #FF0000', left: 'dashed #00FF00', top: 'odd #000000' } }, { width: 80, height: 22 });
        expect(css.fontFamily).toBe('"Georgia", sans-serif');
        expect(css.fontSize).toBe('24px');
        expect(css.textDecoration).toBe('underline line-through');
        expect(css.paddingLeft).toBe(20);
        expect(css.borderBottom).toBe('2px solid #FF0000');
        expect(css.borderLeft).toBe('1px dashed #00FF00');
        expect(css.borderTop).toBeUndefined();
    });

    it('an indent of right-aligned text sits on the right; a data bar fills its share of the cell', () => {
        expect(cellCss({ horizontal: 'right', indent: 1 }, { width: 80, height: 22 }).paddingRight).toBe(12);
        const bar = cellCss({ bar: '#638EC6' }, { width: 80, height: 22 }, { bar: 0.5 });
        expect(bar.backgroundImage).toBe('linear-gradient(90deg, #638EC6 0%, #638EC655 50%, transparent 50%)');
        expect(cellCss({ bar: '#638EC6' }, { width: 80, height: 22 }).backgroundImage).toBeUndefined();
    });
});

describe('row heights', () => {
    it('rows of their own height move the rows below them; a hidden row takes no room', () => {
        const g = geometryOf(META);
        expect(g.height(1)).toBe(2 * ROW_H);
        expect(g.height(2)).toBe(ROW_H);
        expect(g.height(3)).toBe(0);
        expect(g.top(1)).toBe(0);
        expect(g.top(2)).toBe(2 * ROW_H);
        expect(g.top(4)).toBe(3 * ROW_H);
        expect(g.top(g.rows + 1), 'one row taller, one hidden').toBe(g.rows * ROW_H);
        expect(g.rowAt(2 * ROW_H + 1)).toBe(2);
        expect(g.rowAt(3 * ROW_H + 1)).toBe(4);
        expect(HEADER_H).toBeGreaterThan(0);
    });

    it('the rows on screen follow the heights; the heights of every loaded window are kept', () => {
        const g = geometryOf(META);
        const { first, last } = visibleRows(g, 0, 10 * ROW_H);
        expect(first).toBe(2);
        expect(last).toBeGreaterThanOrEqual(11);
        const merged = heightsByRow([{ ...META, from: 1, to: 100, rows: [] }, undefined, { ...META, heights: { 150: 10 }, from: 101, to: 200, rows: [] }]);
        expect(merged).toEqual({ 1: 40, 3: 0, 150: 10 });
    });
});
