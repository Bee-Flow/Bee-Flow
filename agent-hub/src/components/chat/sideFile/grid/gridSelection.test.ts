import { describe, expect, it } from 'vitest';
import { cellRef, columnIndex, columnName, parseCellRef, parseRange, rangeText, MAX_ROW } from './cellRefs';
import { arrowKey, clickCell, clickColumn, clickRow, dragTo, EMPTY_SEL, itemsOf, rangesOf, type GridSel } from './gridSelection';

/**
 * Selecting in the grid of a workbook: a click picks a cell, a drag a range, a header a whole column or row; Shift
 * extends from the anchor, Ctrl adds a block or takes the cell out again; the arrow keys move and Shift extends.
 * Each block is one ref "Sheet1!B2:D9".
 */
const none = { shift: false, add: false };
const shift = { shift: true, add: false };
const add = { shift: false, add: true };
const refs = (sel: GridSel, sheet = 'Sheet1') => itemsOf(sheet, sel.ranges).map((i) => i.ref);

describe('cell refs', () => {
    it('columns, ranges and sheets read and write as a workbook does', () => {
        expect([columnName(1), columnName(26), columnName(27), columnName(703)]).toEqual(['A', 'Z', 'AA', 'AAA']);
        expect(columnIndex('AB')).toBe(28);
        expect(rangeText(parseRange('D9:B2') ?? EMPTY_SEL.ranges[0] as never)).toBe('B2:D9');
        expect(rangeText(parseRange('C:B') as never)).toBe('B:C');
        expect(rangeText(parseRange('5:3') as never)).toBe('3:5');
        expect(parseRange('B2:C')).toBeNull();
        expect(parseRange('Total')).toBeNull();
        expect(cellRef('Q1 2026', { top: 2, left: 2, bottom: 2, right: 2 })).toBe("'Q1 2026'!B2");
        expect(cellRef("Ann's", { top: 1, left: 1, bottom: MAX_ROW, right: 1 })).toBe("'Ann''s'!A:A");
        expect(cellRef('A1', { top: 1, left: 1, bottom: 1, right: 1 })).toBe("'A1'!A1");
        expect(parseCellRef("'Ann''s'!B2:C3")).toEqual({ sheet: "Ann's", range: { top: 2, left: 2, bottom: 3, right: 3 } });
    });
});

describe('grid selection', () => {
    it('a click picks a cell, a drag a range from it, Shift-click extends from the anchor', () => {
        const one = clickCell(EMPTY_SEL, { row: 2, col: 2 }, none);
        expect(refs(one)).toEqual(['Sheet1!B2']);
        expect(refs(dragTo(one, { row: 9, col: 4 }))).toEqual(['Sheet1!B2:D9']);
        expect(refs(clickCell(one, { row: 1, col: 1 }, shift))).toEqual(['Sheet1!A1:B2']);
    });

    it('Ctrl adds a block, and takes a cell out again', () => {
        const one = clickCell(EMPTY_SEL, { row: 2, col: 2 }, none);
        const two = clickCell(one, { row: 5, col: 3 }, add);
        expect(refs(two)).toEqual(['Sheet1!B2', 'Sheet1!C5']);
        expect(refs(clickCell(two, { row: 2, col: 2 }, add))).toEqual(['Sheet1!C5']);
    });

    it('headers pick whole columns and rows; Shift extends them', () => {
        const col = clickColumn(EMPTY_SEL, 2, none);
        expect(refs(col)).toEqual(['Sheet1!B:B']);
        expect(refs(clickColumn(col, 4, shift))).toEqual(['Sheet1!B:D']);
        const row = clickRow(EMPTY_SEL, 3, none);
        expect(refs(clickRow(row, 5, shift))).toEqual(['Sheet1!3:5']);
        expect(refs(clickRow(row, 7, add))).toEqual(['Sheet1!3:3', 'Sheet1!7:7']);
    });

    it('the arrow keys move the active cell within the grid; Shift extends', () => {
        const bounds = { rows: 40, columns: 8 };
        const start = arrowKey(EMPTY_SEL, 'ArrowDown', false, bounds) as GridSel;
        expect(refs(start)).toEqual(['Sheet1!A1']);
        const right = arrowKey(start, 'ArrowRight', false, bounds) as GridSel;
        expect(refs(right)).toEqual(['Sheet1!B1']);
        const wide = arrowKey(arrowKey(right, 'ArrowDown', true, bounds) as GridSel, 'ArrowRight', true, bounds) as GridSel;
        expect(refs(wide)).toEqual(['Sheet1!B1:C2']);
        expect(refs(arrowKey(start, 'ArrowUp', false, bounds) as GridSel)).toEqual(['Sheet1!A1']);
        expect(arrowKey(start, 'Enter', false, bounds)).toBeNull();
    });

    it('the panel\'s items come back as blocks of the sheet on screen only', () => {
        expect(rangesOf('Sheet1', ['Sheet1!B2:C3', 'Other!A1', 's2/7'])).toEqual([{ top: 2, left: 2, bottom: 3, right: 3 }]);
    });
});
