// The geometry of the panel's grid of a sheet: how many rows and columns it shows, how wide each
// column is, which rows are on screen while it scrolls, where merged cells are, and how a cell's
// formatting reads as CSS. Pure, so the grid component only draws.
import type { CSSProperties } from 'react';
import type { GridCell, GridStyle, GridWindow } from '@/api/queries/filePreviews';
import { parseRange, type CellRange } from './cellRefs';

export const ROW_H = 22;
export const HEADER_H = 22;
export const ROWNUM_W = 44;
const DEFAULT_COL_W = 80;
/** Rows drawn above and below the ones on screen. */
const OVERSCAN = 10;
/** The height a grid assumes before it has been measured. */
const FALLBACK_VIEW_H = 600;
/** Empty rows and columns shown past the used part, and the least shown. */
const EXTRA_ROWS = 20;
const MIN_ROWS = 40;
const EXTRA_COLS = 3;
const MIN_COLS = 8;
/** Columns drawn at most (no sideways virtualising). */
const MAX_COLS_SHOWN = 260;

export type GridMeta = Omit<GridWindow, 'from' | 'to' | 'rows'>;

export interface GridGeometry {
    rows: number;
    columns: number;
    frozenRows: number;
    frozenCols: number;
    /** Width per column (index 1..columns); 0: hidden. */
    widths: number[];
    /** Left edge per column inside the grid (after the row numbers). */
    lefts: number[];
    totalWidth: number;
}

export function geometryOf(meta: GridMeta): GridGeometry {
    const rows = Math.max(meta.size.rows + EXTRA_ROWS, MIN_ROWS);
    const columns = Math.min(MAX_COLS_SHOWN, Math.max(meta.size.columns + EXTRA_COLS, MIN_COLS));
    const set = new Map(meta.columns.map((c) => [c.column, c.width]));
    const widths = [0];
    const lefts = [0];
    let x = ROWNUM_W;
    for (let c = 1; c <= columns; c += 1) {
        const w = set.get(c) ?? meta.defaultWidth ?? DEFAULT_COL_W;
        widths.push(w);
        lefts.push(x);
        x += w;
    }
    return { rows, columns, frozenRows: meta.frozen?.rows ?? 0, frozenCols: Math.min(columns, meta.frozen?.columns ?? 0), widths, lefts, totalWidth: x };
}

/** The rows below the frozen ones to draw while the body is scrolled to `scrollTop`. */
export function visibleRows(g: GridGeometry, scrollTop: number, viewHeight: number): { first: number; last: number } {
    const view = viewHeight > 0 ? viewHeight : FALLBACK_VIEW_H;
    const firstBody = g.frozenRows + 1;
    const first = Math.max(firstBody, firstBody + Math.floor(scrollTop / ROW_H) - OVERSCAN);
    const last = Math.min(g.rows, firstBody + Math.ceil((scrollTop + view) / ROW_H) + OVERSCAN);
    return { first, last: Math.max(first, last) };
}

export interface Merges {
    /** The block of a merge, by its top-left cell ("row:col"). */
    anchors: Map<string, CellRange>;
    /** Cells under a merge other than its top-left one. */
    covered: Set<string>;
}

export const cellKey = (row: number, col: number) => `${row}:${col}`;

export function mergesOf(list: readonly string[]): Merges {
    const anchors = new Map<string, CellRange>();
    const covered = new Set<string>();
    for (const text of list) {
        const r = parseRange(text);
        if (!r || r.bottom - r.top > 1000 || r.right - r.left > 1000) continue;
        anchors.set(cellKey(r.top, r.left), r);
        for (let row = r.top; row <= r.bottom; row += 1) for (let col = r.left; col <= r.right; col += 1) if (row !== r.top || col !== r.left) covered.add(cellKey(row, col));
    }
    return { anchors, covered };
}

const ALIGN: Readonly<Record<string, CSSProperties['textAlign']>> = Object.freeze({ left: 'left', center: 'center', centerContinuous: 'center', right: 'right', justify: 'justify' });
const VALIGN: Readonly<Record<string, CSSProperties['alignItems']>> = Object.freeze({ top: 'flex-start', center: 'center', bottom: 'flex-end' });

/** A cell's formatting as CSS: the workbook's own, so it is data, not a design choice. */
export function cellCss(style: GridStyle | undefined, box: { width: number; height: number }): CSSProperties {
    const css: CSSProperties = { width: box.width, height: box.height };
    if (!style) return css;
    if (style.bold) css.fontWeight = 600;
    if (style.italic) css.fontStyle = 'italic';
    if (style.underline) css.textDecoration = 'underline';
    if (style.color) css.color = style.color;
    if (style.fill) css.backgroundColor = style.fill;
    if (style.horizontal && ALIGN[style.horizontal]) css.textAlign = ALIGN[style.horizontal];
    if (style.vertical && VALIGN[style.vertical]) css.alignItems = VALIGN[style.vertical];
    if (style.wrap) css.whiteSpace = 'normal';
    return css;
}

/** The cells of the loaded windows by row. */
export function cellsByRow(windows: ReadonlyArray<GridWindow | undefined>): Map<number, Map<number, GridCell>> {
    const out = new Map<number, Map<number, GridCell>>();
    for (const w of windows) {
        for (const row of w?.rows ?? []) out.set(row.row, new Map(row.cells.map((c) => [c.column, c])));
    }
    return out;
}
