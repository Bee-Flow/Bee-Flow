// The keyboard of the panel's grid, as in a spreadsheet, as pure steps from one selection to the next: every arrow
// press moves the active cell (Shift extends from the anchor), Home / End go to the start / end of the row,
// Ctrl+Home / Ctrl+End to the first / last used cell, Ctrl+arrow to the edge of the data (or over a gap to the next
// data, or to the edge of the grid), PageUp / PageDown by a screen, Ctrl+A takes the whole sheet.
import type { GridCell } from '@/api/queries/filePreviews';
import { MAX_COL, MAX_ROW, type Cell } from './cellRefs';
import { clickCell, dragTo, type GridSel } from './gridSelection';

export interface NavContext {
    /** The rows and columns the grid draws. */
    rows: number;
    columns: number;
    /** The last used row and column of the sheet. */
    usedRows: number;
    usedCols: number;
    /** Rows on one screen. */
    page: number;
    /** Where the cursor starts when nothing is active. */
    origin: Cell;
    filled: (row: number, col: number) => boolean;
}

export interface KeyMods { shift: boolean; ctrl: boolean }

const STEPS: Readonly<Record<string, Cell>> = Object.freeze({
    ArrowUp: { row: -1, col: 0 }, ArrowDown: { row: 1, col: 0 }, ArrowLeft: { row: 0, col: -1 }, ArrowRight: { row: 0, col: 1 },
});

/** The whole sheet selected; the active cell stays where it is. */
export function selectSheet(sel: GridSel): GridSel {
    const active = sel.active ?? { row: 1, col: 1 };
    return { ranges: [{ top: 1, left: 1, bottom: MAX_ROW, right: MAX_COL }], anchor: { row: 1, col: 1 }, active };
}

/** The top-left cell of the used part of the loaded rows; A1 for an empty sheet. */
export function originOf(cells: ReadonlyMap<number, ReadonlyMap<number, GridCell>>): Cell {
    let row = 0;
    let col = 0;
    for (const [r, line] of cells) {
        for (const [c, cell] of line) {
            if (!cell.text) continue;
            if (!row || r < row) row = r;
            if (!col || c < col) col = c;
        }
    }
    return { row: row || 1, col: col || 1 };
}

const clamp = (n: number, max: number) => Math.min(max, Math.max(1, n));

/** Ctrl+arrow: to the last filled cell of this run, else over empty cells to the next filled one, else to the edge. */
function jump(from: Cell, step: Cell, nav: NavContext): Cell {
    const inside = (c: Cell) => c.row >= 1 && c.col >= 1 && c.row <= nav.rows && c.col <= nav.columns;
    const next = (c: Cell): Cell => ({ row: c.row + step.row, col: c.col + step.col });
    let cur = from;
    if (!inside(next(cur))) return cur;
    if (nav.filled(cur.row, cur.col) && nav.filled(next(cur).row, next(cur).col)) {
        while (inside(next(cur)) && nav.filled(next(cur).row, next(cur).col)) cur = next(cur);
        return cur;
    }
    cur = next(cur);
    while (inside(next(cur)) && !nav.filled(cur.row, cur.col)) cur = next(cur);
    return cur;
}

function target(from: Cell, key: string, mods: KeyMods, nav: NavContext): Cell | null {
    const step = STEPS[key];
    if (step) {
        if (mods.ctrl) return jump(from, step, nav);
        return { row: clamp(from.row + step.row, nav.rows), col: clamp(from.col + step.col, nav.columns) };
    }
    if (key === 'Home') return mods.ctrl ? { row: 1, col: 1 } : { row: from.row, col: 1 };
    if (key === 'End') return mods.ctrl ? { row: Math.max(1, nav.usedRows), col: Math.max(1, nav.usedCols) } : { row: from.row, col: Math.max(1, nav.usedCols) };
    if (key === 'PageDown') return { row: clamp(from.row + nav.page, nav.rows), col: from.col };
    if (key === 'PageUp') return { row: clamp(from.row - nav.page, nav.rows), col: from.col };
    return null;
}

/** The selection after a key; null for a key the grid does not handle. */
export function navKey(sel: GridSel, key: string, mods: KeyMods, nav: NavContext): GridSel | null {
    if (mods.ctrl && (key === 'a' || key === 'A')) return selectSheet(sel);
    const from = sel.active ?? nav.origin;
    const to = target(from, key, mods, nav);
    if (!to) return null;
    if (mods.shift) return dragTo(sel.anchor ? sel : { ...sel, anchor: from }, to);
    return clickCell(sel, to, { shift: false, add: false });
}
