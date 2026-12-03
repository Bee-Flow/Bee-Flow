// Where the grid's "ask" button goes for the last selected block: beside it (below, right, above, left), only where
// the button covers no selected cell and no cell with something in it; otherwise in the column-letter row above the
// sheet, lined up with the block's right edge, where it covers no cell at all. Positions are in the grid's content px.
import type { CellRange } from './cellRefs';
import { HEADER_H, ROWNUM_W, type GridGeometry } from './gridLayout';

export const ASK_BOX = Object.freeze({ w: 150, h: 28 });
const GAP = 4;
const SIDE_GAP = 6;

export interface AskPlace { where: 'below' | 'right' | 'above' | 'left' | 'header'; left: number; top: number }

interface Box { left: number; top: number }

/** True when a button at `box` lies on the sheet and covers only cells that are empty and not selected. */
function freeAt(g: GridGeometry, box: Box, occupied: (row: number, col: number) => boolean): boolean {
    const right = box.left + ASK_BOX.w;
    if (box.left < ROWNUM_W || right > g.totalWidth || box.top < HEADER_H) return false;
    const firstRow = g.rowAt(box.top - HEADER_H);
    const lastRow = g.rowAt(box.top + ASK_BOX.h - HEADER_H);
    if (lastRow > g.rows) return false;
    for (let col = 1; col <= g.columns; col += 1) {
        const x = g.lefts[col] ?? 0;
        const w = g.widths[col] ?? 0;
        if (!w || x + w <= box.left || x >= right) continue;
        for (let row = firstRow; row <= lastRow; row += 1) if (occupied(row, col)) return false;
    }
    return true;
}

export function askPlace(g: GridGeometry, block: CellRange, occupied: (row: number, col: number) => boolean): AskPlace {
    const right = Math.min(block.right, g.columns);
    const bottom = Math.min(block.bottom, g.rows);
    const top = Math.min(block.top, g.rows);
    const edge = (g.lefts[right] ?? ROWNUM_W) + (g.widths[right] ?? 0);
    const start = g.lefts[Math.min(block.left, g.columns)] ?? ROWNUM_W;
    const alignedLeft = Math.max(ROWNUM_W, edge - ASK_BOX.w);
    const middle = HEADER_H + g.top(top) + Math.round((g.height(top) - ASK_BOX.h) / 2);
    const tries: Array<[AskPlace['where'], Box, boolean]> = [
        ['below', { left: alignedLeft, top: HEADER_H + g.top(bottom + 1) + GAP }, block.bottom < g.rows],
        ['right', { left: edge + SIDE_GAP, top: middle }, true],
        ['above', { left: alignedLeft, top: HEADER_H + g.top(top) - ASK_BOX.h - GAP }, top > 1],
        ['left', { left: start - SIDE_GAP - ASK_BOX.w, top: middle }, true],
    ];
    for (const [where, box, possible] of tries) if (possible && freeAt(g, box, occupied)) return { where, ...box };
    return { where: 'header', left: Math.max(ROWNUM_W, Math.min(alignedLeft, g.totalWidth - ASK_BOX.w)), top: 0 };
}
