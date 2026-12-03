import { describe, expect, it } from 'vitest';
import { EMPTY_SEL, itemsOf, rangesOf, type GridSel } from './gridSelection';
import { navKey, originOf, selectSheet, type NavContext } from './gridKeys';

/**
 * The keyboard of the panel's grid as in a spreadsheet: every arrow press moves the active cell (from the origin when
 * nothing is active yet), Shift extends, Home / End go to the start / end of the row, Ctrl+Home / Ctrl+End to the
 * first / last used cell, Ctrl+arrow jumps to the edge of the data, PageUp / PageDown by a screen, Ctrl+A takes the
 * whole sheet.
 */
const filled = new Set(['1:1', '1:2', '1:3', '2:1', '3:1', '4:1', '7:1', '2:3']);
const nav: NavContext = {
    rows: 40, columns: 8, usedRows: 7, usedCols: 3, page: 10, origin: { row: 1, col: 1 },
    filled: (row, col) => filled.has(`${row}:${col}`),
};
const refs = (s: GridSel) => itemsOf('Sheet1', s.ranges).map((i) => i.ref);
const at = (row: number, col: number): GridSel => ({ ranges: [{ top: row, left: col, bottom: row, right: col }], anchor: { row, col }, active: { row, col } });
const press = (sel: GridSel, key: string, mods: { shift?: boolean; ctrl?: boolean } = {}) => navKey(sel, key, { shift: !!mods.shift, ctrl: !!mods.ctrl }, nav) as GridSel;

describe('gridKeys', () => {
    it('every arrow press moves, also the first one; Shift extends; the grid edge stops', () => {
        expect(refs(press(EMPTY_SEL, 'ArrowDown'))).toEqual(['Sheet1!A2']);
        const right = press(at(1, 1), 'ArrowRight');
        expect(right.active).toEqual({ row: 1, col: 2 });
        expect(refs(press(press(right, 'ArrowDown', { shift: true }), 'ArrowRight', { shift: true }))).toEqual(['Sheet1!B1:C2']);
        expect(refs(press(at(1, 1), 'ArrowUp'))).toEqual(['Sheet1!A1']);
        expect(navKey(at(1, 1), 'Enter', { shift: false, ctrl: false }, nav)).toBeNull();
    });

    it('Home, End, Ctrl+Home and Ctrl+End', () => {
        expect(press(at(5, 4), 'Home').active).toEqual({ row: 5, col: 1 });
        expect(press(at(5, 1), 'End').active).toEqual({ row: 5, col: 3 });
        expect(press(at(5, 4), 'Home', { ctrl: true }).active).toEqual({ row: 1, col: 1 });
        expect(press(at(2, 2), 'End', { ctrl: true }).active).toEqual({ row: 7, col: 3 });
        expect(refs(press(at(2, 2), 'End', { ctrl: true, shift: true }))).toEqual(['Sheet1!B2:C7']);
    });

    it('Ctrl+arrow jumps to the edge of the data, then over the gap to the next data, then to the grid edge', () => {
        expect(press(at(1, 1), 'ArrowDown', { ctrl: true }).active).toEqual({ row: 4, col: 1 });
        expect(press(at(4, 1), 'ArrowDown', { ctrl: true }).active).toEqual({ row: 7, col: 1 });
        expect(press(at(7, 1), 'ArrowDown', { ctrl: true }).active).toEqual({ row: 40, col: 1 });
        expect(press(at(1, 1), 'ArrowRight', { ctrl: true }).active).toEqual({ row: 1, col: 3 });
        expect(press(at(2, 1), 'ArrowRight', { ctrl: true }).active).toEqual({ row: 2, col: 3 });
        expect(press(at(7, 1), 'ArrowUp', { ctrl: true }).active).toEqual({ row: 4, col: 1 });
    });

    it('PageDown and PageUp move by a screen of rows', () => {
        expect(press(at(3, 2), 'PageDown').active).toEqual({ row: 13, col: 2 });
        expect(press(at(3, 2), 'PageUp').active).toEqual({ row: 1, col: 2 });
    });

    it('Ctrl+A and the corner take the whole sheet: one item, the sheet ref of its kind', () => {
        const all = press(at(3, 2), 'a', { ctrl: true });
        expect(itemsOf('Sheet1', all.ranges)).toEqual([{ ref: 'Sheet1', slide: 0, role: 'sheet' }]);
        expect(itemsOf('Q3', selectSheet(EMPTY_SEL).ranges)).toEqual([{ ref: "'Q3'", slide: 0, role: 'sheet' }]);
        expect(rangesOf('Q3', ["'Q3'"])).toEqual(selectSheet(EMPTY_SEL).ranges);
        expect(rangesOf('My sheet', ["'My sheet'", 'Other'])).toHaveLength(1);
    });

    it('the origin is the first cell of the used range', () => {
        const cells = new Map([[3, new Map([[4, { column: 4, text: 'x' }]])], [5, new Map([[2, { column: 2, text: 'y' }]])]]);
        expect(originOf(cells)).toEqual({ row: 3, col: 2 });
        expect(originOf(new Map())).toEqual({ row: 1, col: 1 });
    });
});
