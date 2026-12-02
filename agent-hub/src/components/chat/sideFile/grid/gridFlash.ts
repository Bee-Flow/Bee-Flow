// What a change to a workbook shows in the panel's grid besides the outlined cells: where the grid scrolls so the
// first changed block is in view (not to empty rows far below), and which sheet tabs are outlined: a sheet changed
// as a whole ("Data", "'Q1 2026'") or a change on a sheet that is not on screen.
import { parseCellRef, type CellRange } from './cellRefs';
import { HEADER_H, ROW_H, ROWNUM_W, type GridGeometry } from './gridLayout';

export interface GridView { top: number; left: number; height: number; width: number }

/** A ref that names a whole sheet (no "!"), unquoted; null for anything else. */
function wholeSheet(ref: string): string | null {
    if (!ref || ref.includes('!')) return null;
    if (ref.length >= 2 && ref.startsWith("'") && ref.endsWith("'")) return ref.slice(1, -1).split("''").join("'");
    return ref;
}

/** The sheets whose tab is outlined for these changed refs, seen from the sheet on screen. */
export function flashedSheets(current: string, refs: readonly string[]): Set<string> {
    const out = new Set<string>();
    for (const ref of refs) {
        const whole = wholeSheet(ref);
        if (whole) { out.add(whole); continue; }
        const cells = parseCellRef(ref);
        if (cells && cells.sheet !== current) out.add(cells.sheet);
    }
    return out;
}

/** Where the body starts after the frozen columns, in grid px. */
const frozenRight = (g: GridGeometry) => (g.frozenCols ? (g.lefts[g.frozenCols] ?? ROWNUM_W) + (g.widths[g.frozenCols] ?? 0) : ROWNUM_W);

/** Where `row` starts in the scrolling body (below the column letters and the frozen rows), as drawn. */
const bodyY = (g: GridGeometry, row: number) => g.top(row) - g.top(g.frozenRows + 1);

/** Whether `row` is wholly in the body seen at scroll position `top` in a view `height` px tall; frozen rows always are. */
function rowInView(g: GridGeometry, row: number, top: number, height: number): boolean {
    if (row <= g.frozenRows) return true;
    const bodyH = Math.max(ROW_H, height - HEADER_H - g.top(g.frozenRows + 1));
    const y = bodyY(g, row);
    return y >= top && y + g.height(row) <= top + bodyH;
}

/**
 * The scroll position that brings block `r` into view, with a row of what is above it; null when it is in view
 * already (the grid does not jump under a person who is looking at it).
 */
export function scrollToBlock(g: GridGeometry, r: CellRange, now: GridView): { top: number; left: number } | null {
    const row = Math.min(r.top, g.rows);
    const col = Math.min(r.left, g.columns);
    const rowSeen = rowInView(g, row, now.top, now.height);
    const start = frozenRight(g);
    const x = (g.lefts[col] ?? start) - start;
    const colSeen = col <= g.frozenCols || (x >= now.left && x + (g.widths[col] ?? 0) <= now.left + Math.max(0, now.width - start));
    if (rowSeen && colSeen) return null;
    return { top: rowSeen ? now.top : Math.max(0, bodyY(g, Math.max(g.frozenRows + 1, row - 1))), left: colSeen ? now.left : Math.max(0, x) };
}

/** Where the grid scrolls when a key moves the cursor to `row` out of view (the row half way down); null when it is in view. */
export function keyScrollTop(g: GridGeometry, row: number, now: Pick<GridView, 'top' | 'height'>): number | null {
    if (rowInView(g, row, now.top, now.height)) return null;
    return Math.max(0, HEADER_H + g.top(row) - now.height / 2);
}
