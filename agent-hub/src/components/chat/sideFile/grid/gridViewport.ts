// The sheet can reach XFD. Keep only the columns around the viewport in the DOM,
// in addition to frozen columns. The width of skipped cells remains scrollable.
import type { GridCell } from '@/api/queries/filePreviews';
import type { Cell } from './cellRefs';
import { cellKey, HEADER_H, ROWNUM_W, type GridGeometry, type Merges } from './gridLayout';
import type { GridView } from './gridFlash';

export interface ColumnWindow {
    fixed: number[];
    body: number[];
}

const OVERSCAN = 2;
const FALLBACK_WIDTH = 720;
const startOf = (g: GridGeometry, col: number) => g.lefts[col] ?? g.totalWidth;
const frozenEdge = (g: GridGeometry) => startOf(g, g.frozenCols + 1);

/** Last column starting at or before x. Equal offsets skip hidden columns. */
export function columnAt(g: GridGeometry, x: number): number {
    let lo = 1;
    let hi = g.columns;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (startOf(g, mid) <= x) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

function visible(g: GridGeometry, first: number, last: number): number[] {
    const cells = [];
    for (let c = first; c <= last; c += 1) if ((g.widths[c] ?? 0) > 0) cells.push(c);
    return cells;
}

export function visibleColumns(g: GridGeometry, left: number, width: number): ColumnWindow {
    const end = width || FALLBACK_WIDTH;
    const fixed = visible(g, 1, Math.min(g.frozenCols, columnAt(g, end)));
    const from = Math.max(g.frozenCols + 1, columnAt(g, left + frozenEdge(g)) - OVERSCAN);
    const to = Math.min(g.columns, columnAt(g, left + end) + OVERSCAN);
    return { fixed, body: visible(g, from, to) };
}

/** A merged value or text overflowing from a neighbouring cell can start outside the viewport. */
export function rowColumns(window: ColumnWindow, g: GridGeometry, merges: Merges, row: number, cells?: ReadonlyMap<number, GridCell>): number[] {
    const { fixed, body } = window;
    const first = body[0];
    const last = body.at(-1);
    if (!first || !last) return fixed;
    const cols = [...fixed];
    if (merges.covered.has(cellKey(row, first))) {
        let c = first;
        while (c > g.frozenCols && merges.covered.has(cellKey(row, c))) c -= 1;
        if (c > g.frozenCols && merges.anchors.has(cellKey(row, c))) cols.push(c);
    } else if (cells?.size) {
        const before = adjacentText(cells, g, first, -1);
        if (before) cols.push(before);
    }
    cols.push(...body);
    const after = cells?.size && adjacentText(cells, g, last, 1);
    if (after) cols.push(after);
    return cols;
}

/** cellOverflow.ts never spills past forty neighbours or the frozen edge. */
function adjacentText(cells: ReadonlyMap<number, GridCell>, g: GridGeometry, edge: number, step: 1 | -1) {
    for (let c = edge + step; c > g.frozenCols && c <= g.columns && Math.abs(c - edge) <= 40; c += step) {
        if (cells.get(c)?.text && g.widths[c]) return c;
    }
    return null;
}

/** Target while dragging, including just beyond the grid, under the floating button or before the next paint. */
export function dragCell(g: GridGeometry, view: GridView, x: number, y: number): Cell {
    const dx = Math.max(ROWNUM_W, Math.min(x, view.width - 1));
    const dy = Math.max(0, Math.min(y, view.height - 1) - HEADER_H);
    const left = dx < frozenEdge(g) ? dx : dx + view.left;
    const top = dy < g.top(g.frozenRows + 1) ? dy : dy + view.top;
    return {
        col: columnAt(g, Math.min(left, g.totalWidth - 1)),
        row: Math.min(g.rows, g.rowAt(Math.min(top, g.top(g.rows + 1) - 1))),
    };
}

/** Pixels per frame, increasing as the pointer approaches or passes the edge. */
export function edgeSpeed(point: number, start: number, end: number): number {
    const edge = Math.min(20, (end - start) / 3);
    if (edge <= 0) return 0;
    if (point < start + edge) return -Math.min(26, Math.ceil(start + edge - point));
    if (point > end - edge) return Math.min(26, Math.ceil(point - end + edge));
    return 0;
}
