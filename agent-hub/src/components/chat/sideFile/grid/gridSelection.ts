// Selecting in the panel's read-only grid of a workbook, as pure steps from one selection to the
// next: a click picks a cell, a drag a range, a column or row header the whole column or row;
// Shift extends from where the selection started (the anchor), Ctrl / Cmd adds another block (or
// takes that cell out again); the arrow keys move the active cell, with Shift extending. Each block
// becomes one item "Sheet1!B2:D9" (role 'cells').
import type { SelectedItem } from '../fileSelection';
import { MAX_SELECTED } from '../selectionChips';
import {
    MAX_COL, MAX_ROW, cellRange, cellRef, parseCellRef, rangeBetween, sameRange, type Cell, type CellRange,
} from './cellRefs';

export interface GridSel {
    ranges: CellRange[];
    /** Where Shift extends from. */
    anchor: Cell | null;
    /** The cell the keyboard is on. */
    active: Cell | null;
}

export interface Mods { shift: boolean; add: boolean }

export const EMPTY_SEL: GridSel = Object.freeze({ ranges: [], anchor: null, active: null }) as GridSel;

const replaceLast = (ranges: readonly CellRange[], r: CellRange) => (ranges.length ? [...ranges.slice(0, -1), r] : [r]);
const capped = (ranges: CellRange[]) => ranges.slice(0, MAX_SELECTED);

/** A click on a cell. */
export function clickCell(sel: GridSel, cell: Cell, mods: Mods): GridSel {
    if (mods.shift && sel.anchor) return { ...sel, ranges: replaceLast(sel.ranges, rangeBetween(sel.anchor, cell)), active: cell };
    if (mods.add) {
        const one = cellRange(cell);
        const there = sel.ranges.some((r) => sameRange(r, one));
        return { ranges: there ? sel.ranges.filter((r) => !sameRange(r, one)) : capped([...sel.ranges, one]), anchor: cell, active: cell };
    }
    return { ranges: [cellRange(cell)], anchor: cell, active: cell };
}

/** The pointer dragged from the anchor to this cell. */
export function dragTo(sel: GridSel, cell: Cell): GridSel {
    if (!sel.anchor) return clickCell(sel, cell, { shift: false, add: false });
    return { ...sel, ranges: replaceLast(sel.ranges, rangeBetween(sel.anchor, cell)), active: cell };
}

interface Line { block: (from: number, to: number) => CellRange; at: number; anchorAt: number | null; cell: Cell }

function wholeLine(sel: GridSel, { block, at, anchorAt, cell }: Line, mods: Mods): GridSel {
    if (mods.shift && anchorAt !== null) return { ...sel, ranges: replaceLast(sel.ranges, block(anchorAt, at)), active: cell };
    const r = block(at, at);
    if (mods.add) return { ranges: capped([...sel.ranges.filter((x) => !sameRange(x, r)), r]), anchor: cell, active: cell };
    return { ranges: [r], anchor: cell, active: cell };
}

/** A click on a column header: the whole column (Shift: from the anchor's column). */
export function clickColumn(sel: GridSel, col: number, mods: Mods): GridSel {
    const block = (a: number, b: number): CellRange => ({ top: 1, bottom: MAX_ROW, left: Math.min(a, b), right: Math.max(a, b) });
    return wholeLine(sel, { block, at: col, anchorAt: sel.anchor?.col ?? null, cell: { row: sel.active?.row ?? 1, col } }, mods);
}

/** A click on a row header: the whole row (Shift: from the anchor's row). */
export function clickRow(sel: GridSel, row: number, mods: Mods): GridSel {
    const block = (a: number, b: number): CellRange => ({ top: Math.min(a, b), bottom: Math.max(a, b), left: 1, right: MAX_COL });
    return wholeLine(sel, { block, at: row, anchorAt: sel.anchor?.row ?? null, cell: { row, col: sel.active?.col ?? 1 } }, mods);
}

const STEPS: Readonly<Record<string, Cell>> = Object.freeze({
    ArrowUp: { row: -1, col: 0 }, ArrowDown: { row: 1, col: 0 }, ArrowLeft: { row: 0, col: -1 }, ArrowRight: { row: 0, col: 1 },
});

/** An arrow key: the active cell moves (within `bounds`); Shift extends from the anchor. Null for another key. */
export function arrowKey(sel: GridSel, key: string, shift: boolean, bounds: { rows: number; columns: number }): GridSel | null {
    const step = STEPS[key];
    if (!step) return null;
    const from = sel.active ?? { row: 1, col: 1 };
    const next = sel.active
        ? { row: Math.min(bounds.rows, Math.max(1, from.row + step.row)), col: Math.min(bounds.columns, Math.max(1, from.col + step.col)) }
        : from;
    if (shift && sel.anchor) return dragTo(sel, next);
    return clickCell(sel, next, { shift: false, add: false });
}

/** The selection's blocks as items on `sheet`. */
export function itemsOf(sheet: string, ranges: readonly CellRange[]): SelectedItem[] {
    return ranges.map((r) => ({ ref: cellRef(sheet, r), slide: 0, role: 'cells' }));
}

/** The blocks of the items that are on `sheet` (the panel's selection back into the grid). */
export function rangesOf(sheet: string, refs: readonly string[]): CellRange[] {
    return refs.map(parseCellRef).filter((p): p is NonNullable<typeof p> => !!p && p.sheet === sheet).map((p) => p.range);
}
