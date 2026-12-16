// The geometry of the panel's grid of a sheet: how many rows and columns it shows, how wide each
// column is, which rows are on screen while it scrolls, where merged cells are, and how a cell's
// formatting reads as CSS. Pure, so the grid component only draws.
import type { CSSProperties } from 'react';
import type { GridCell, GridStyle, GridWindow } from '@/api/queries/filePreviews';
import { MAX_COL, MAX_ROW, parseRange, type CellRange } from './cellRefs';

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
const MIN_ROWS = 100;
const EXTRA_COLS = 3;
const MIN_COLS = 52; // AZ. A blank sheet still needs room to pick where a table goes.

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
    /** The height of a row (0: hidden), its top below the column letters, and the row at a height. */
    height: (row: number) => number;
    top: (row: number) => number;
    rowAt: (y: number) => number;
}

/** Rows of their own height: the workbook's pixels scaled to the grid's row height. */
function rowHeights(meta: GridMeta): Array<[number, number]> {
    const scale = ROW_H / (meta.defaultHeight && meta.defaultHeight > 0 ? meta.defaultHeight : 20);
    return Object.entries(meta.heights ?? {})
        .map(([row, px]): [number, number] => [Number(row), Math.round(px * scale)])
        .filter(([row, h]) => Number.isInteger(row) && row > 0 && h !== ROW_H)
        .sort((a, b) => a[0] - b[0]);
}

function rowGeometry(meta: GridMeta): Pick<GridGeometry, 'height' | 'top' | 'rowAt'> {
    const own = rowHeights(meta);
    const byRow = new Map(own);
    const height = (row: number) => byRow.get(row) ?? ROW_H;
    const top = (row: number) => {
        let y = (row - 1) * ROW_H;
        for (const [r, h] of own) if (r < row) y += h - ROW_H;
        return y;
    };
    const rowAt = (y: number) => {
        let shift = 0;
        for (const [r, h] of own) {
            const start = (r - 1) * ROW_H + shift;
            if (y < start) break;
            if (y < start + h) return r;
            shift += h - ROW_H;
        }
        return Math.max(1, Math.floor((y - shift) / ROW_H) + 1);
    };
    return { height, top, rowAt };
}

export function geometryOf(meta: GridMeta): GridGeometry {
    const rows = Math.min(MAX_ROW, Math.max(meta.size.rows + EXTRA_ROWS, MIN_ROWS));
    const columns = Math.min(MAX_COL, Math.max(meta.size.columns + EXTRA_COLS, MIN_COLS));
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
    return {
        rows, columns, frozenRows: meta.frozen?.rows ?? 0, frozenCols: Math.min(columns, meta.frozen?.columns ?? 0), widths, lefts, totalWidth: x,
        ...rowGeometry(meta),
    };
}

/** The rows below the frozen ones to draw while the body is scrolled to `scrollTop`. */
export function visibleRows(g: GridGeometry, scrollTop: number, viewHeight: number): { first: number; last: number } {
    const view = viewHeight > 0 ? viewHeight : FALLBACK_VIEW_H;
    const firstBody = g.frozenRows + 1;
    const first = Math.max(firstBody, g.rowAt(scrollTop + g.top(firstBody)) - OVERSCAN);
    const last = Math.min(g.rows, g.rowAt(scrollTop + view) + OVERSCAN);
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
/** Excel's border styles as CSS borders. */
const EDGES: Readonly<Record<string, string>> = Object.freeze({
    thin: '1px solid', medium: '2px solid', thick: '3px solid', double: '3px double', hair: '1px dotted', dotted: '1px dotted',
    dashed: '1px dashed', dashDot: '1px dashed', dashDotDot: '1px dotted', mediumDashed: '2px dashed', mediumDashDot: '2px dashed',
    mediumDashDotDot: '2px dotted', slantDashDot: '2px dashed',
});
const SIDES = { top: 'borderTop', right: 'borderRight', bottom: 'borderBottom', left: 'borderLeft' } as const;
/** The grid's text is 12 px for the workbook's usual 11 pt. */
const PX_PER_PT = 12 / 11;
const INDENT_PX = 8;

/** "thin #RRGGBB" as a CSS border; undefined for a style the grid does not know. */
function edgeCss(edge: string): string | undefined {
    const space = edge.indexOf(' ');
    const name = space < 0 ? edge : edge.slice(0, space);
    const kind = Object.hasOwn(EDGES, name) ? EDGES[name] : undefined;
    return kind ? `${kind} ${space < 0 ? '#000000' : edge.slice(space + 1)}` : undefined;
}

function fontCss(css: CSSProperties, style: GridStyle): void {
    if (style.font) css.fontFamily = `"${style.font.split('"').join('').split('\\').join('')}", sans-serif`;
    if (style.size) css.fontSize = `${Math.round(style.size * PX_PER_PT)}px`;
    const lines = [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean);
    if (lines.length) css.textDecoration = lines.join(' ');
}

function edgesCss(css: CSSProperties, style: GridStyle): void {
    for (const [side, key] of Object.entries(SIDES) as Array<[keyof typeof SIDES, (typeof SIDES)[keyof typeof SIDES]]>) {
        const edge = style.border?.[side];
        const value = edge ? edgeCss(edge) : undefined;
        if (value) css[key] = value;
    }
}

/** A cell's formatting as CSS: the workbook's own, so it is data, not a design choice. `bar`: the cell's data bar length. */
export function cellCss(style: GridStyle | undefined, box: { width: number; height: number }, cell: { bar?: number } = {}): CSSProperties {
    const css: CSSProperties = { width: box.width, height: box.height };
    if (!style) return css;
    if (style.bold) css.fontWeight = 600;
    if (style.italic) css.fontStyle = 'italic';
    fontCss(css, style);
    if (style.color) css.color = style.color;
    if (style.fill) css.backgroundColor = style.fill;
    if (style.horizontal && ALIGN[style.horizontal]) css.textAlign = ALIGN[style.horizontal];
    if (style.vertical && VALIGN[style.vertical]) css.alignItems = VALIGN[style.vertical];
    if (style.wrap) css.whiteSpace = 'normal';
    edgesCss(css, style);
    spaceCss(css, style, cell.bar);
    return css;
}

/** The indent, and the data bar drawn behind the text. */
function spaceCss(css: CSSProperties, style: GridStyle, bar: number | undefined): void {
    if (style.indent) css[style.horizontal === 'right' ? 'paddingRight' : 'paddingLeft'] = 4 + style.indent * INDENT_PX;
    if (!style.bar || bar === undefined) return;
    const share = Math.round(Math.min(1, Math.max(0, bar)) * 100);
    css.backgroundImage = `linear-gradient(90deg, ${style.bar} 0%, ${style.bar}55 ${share}%, transparent ${share}%)`;
}

/** The cells of the loaded windows by row. */
export function cellsByRow(windows: ReadonlyArray<GridWindow | undefined>): Map<number, Map<number, GridCell>> {
    const out = new Map<number, Map<number, GridCell>>();
    for (const w of windows) {
        for (const row of w?.rows ?? []) out.set(row.row, new Map(row.cells.map((c) => [c.column, c])));
    }
    return out;
}

/** The rows of their own height from every loaded window. */
export function heightsByRow(windows: ReadonlyArray<GridWindow | undefined>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const w of windows) Object.assign(out, w?.heights ?? {});
    return out;
}
