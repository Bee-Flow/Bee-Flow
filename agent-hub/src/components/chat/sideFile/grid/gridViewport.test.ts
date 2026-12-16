import { describe, expect, it } from 'vitest';
import { MAX_COL, MAX_ROW } from './cellRefs';
import { geometryOf, mergesOf, HEADER_H, ROW_H, ROWNUM_W, type GridMeta } from './gridLayout';
import { columnAt, dragCell, edgeSpeed, rowColumns, visibleColumns } from './gridViewport';

const empty: GridMeta = {
    sheet: 'Sheet1', sheets: [{ name: 'Sheet1' }], size: { rows: 0, columns: 0 }, columns: [],
    styles: [], frozen: null, merges: [], defaultWidth: 64,
};
const g = geometryOf(empty);

describe('The visible sheet', () => {
    it('reaches at least AZ100 on empty and nearly empty sheets, using the existing single 100-row window', () => {
        for (const n of [0, 1, 3]) {
            const grid = geometryOf({ ...empty, size: { columns: n, rows: n } });
            expect(grid.columns).toBe(52);
            expect(grid.rows).toBe(100);
            expect(grid.totalWidth).toBe(ROWNUM_W + 52 * 64);
        }
    });

    it('retains the used range of very large sheets up to XFD1048576, drawing just a window', () => {
        const huge = geometryOf({ ...empty, size: { columns: MAX_COL, rows: MAX_ROW } });
        expect(huge.rows).toBe(MAX_ROW);
        expect(huge.columns).toBe(MAX_COL);
        const first = visibleColumns(huge, 0, 600);
        const last = visibleColumns(huge, huge.totalWidth - 600, 600);
        expect(first.body).toContain(1);
        expect(last.body).toContain(MAX_COL);
        expect(last.body.length).toBeLessThan(14);
        expect(visibleColumns(huge, 700 * 64, 600).body).toContain(702);
    });

    it('keeps frozen headers in place and skips hidden columns', () => {
        const sheet = geometryOf({ ...empty, frozen: { rows: 1, columns: 2 }, columns: [{ column: 3, width: 0 }] });
        expect(columnAt(sheet, ROWNUM_W + 2 * 64)).toBe(4);
        const view = { left: 20 * 64, top: 10 * ROW_H, width: 640, height: 480 };
        const { fixed, body } = visibleColumns(sheet, view.left, view.width);
        expect(fixed).toEqual([1, 2]);
        expect(body).toContain(24);
        expect(body).not.toContain(3);
        expect(dragCell(sheet, view, ROWNUM_W + 1, HEADER_H + 3)).toEqual({ row: 1, col: 1 });
        expect(dragCell(sheet, view, ROWNUM_W + 2 * 64 + 2, HEADER_H + ROW_H + 1)).toEqual({ row: 12, col: 24 });
    });

    it('keeps an offscreen merge anchor or adjacent text while an empty neighbour is in view', () => {
        const slice = visibleColumns(g, 9 * 64, 300);
        const merged = rowColumns(slice, g, mergesOf(['A1:P1']), 1);
        expect(merged).toContain(1);
        const text = new Map([[2, { column: 2, text: 'Product' }], [23, { column: 23, text: 'Price' }]]);
        expect(rowColumns(slice, g, mergesOf([]), 1, text)).toEqual([2, ...slice.body, 23]);
    });

    it('clamps a drag beyond the viewport and stops scrolling away from an edge', () => {
        const view = { left: g.totalWidth - 360, top: HEADER_H + 100 * ROW_H - 220, width: 360, height: 220 };
        expect(dragCell(g, view, 780, 260)).toEqual({ row: 100, col: 52 });
        expect(dragCell(g, { ...view, left: 0, top: 0 }, -45, -50)).toEqual({ row: 1, col: 1 });
        expect(edgeSpeed(0, 44, 300)).toBeLessThan(0);
        expect(edgeSpeed(100, 44, 300)).toBe(0);
        expect(edgeSpeed(299, 44, 300)).toBeGreaterThan(edgeSpeed(281, 44, 300));
        expect(edgeSpeed(5000, 44, 300)).toBeLessThan(30);
    });
});
