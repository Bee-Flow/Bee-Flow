// What the panel's grid draws wider or taller than the workbook says, so looking never shows "####" or a cut header:
// a column whose dates or amounts would show as "#" is drawn wider (up to MAX_FIT_PX; past that a number is still rounded or
// shown as "#", cellOverflow.ts), a column narrower than the longest word of its header is drawn as wide as that word,
// a column the workbook gives no width of its own is drawn as wide as its longest text that the next cell would cut
// (up to MAX_TEXT_FIT_PX: a fitted column, as a spreadsheet makes one; a column the workbook sized keeps its width and
// its text runs on or shows whole on hover and when active), and a header row whose text is still cut (its neighbour holds something, or the text wraps) gets a second line, where
// the text wraps between its words. Only the drawing changes: the file and what the AI reads are untouched.
import type { GridCell, GridStyle } from '@/api/queries/filePreviews';
import { fitNumber, isNumberText } from './cellOverflow';
import { cellKey, geometryOf, mergesOf, type GridGeometry, type GridMeta } from './gridLayout';

/** The widest a column is drawn for its numbers (px). */
export const MAX_FIT_PX = 240;
/** The widest a column without a width of its own is drawn for its text (px). */
export const MAX_TEXT_FIT_PX = 320;
/** Cell padding (px-1 on both sides) and a character's width as a share of the font size, a little wide so it fits. */
const PAD = 8;
const DIGIT_EM = 0.6;
const LETTER_EM = 0.55;
const DEFAULT_COL_W = 80;
const DEFAULT_ROW_PT = 20;

type Rows = ReadonlyMap<number, ReadonlyMap<number, GridCell>>;

/** The grid's text size in px for a size in pt (12 px for the usual 11 pt). */
const fontPx = (style: GridStyle | undefined) => (style?.size ? Math.round((style.size * 12) / 11) : 12);
const styleOf = (meta: GridMeta, cell: GridCell): GridStyle | undefined => (cell.style === undefined ? undefined : meta.styles[cell.style]);
const textPx = (text: string, px: number, em: number) => Math.ceil(PAD + text.length * px * em);

/** The width each column is drawn at by the workbook (index 1..). */
function ownWidth(meta: GridMeta): (col: number) => number {
    const set = new Map(meta.columns.map((c) => [c.column, c.width]));
    return (col) => set.get(col) ?? meta.defaultWidth ?? DEFAULT_COL_W;
}

/**
 * Per column, the width its widest date or amount needs where the column would show it as "#" (a General number is
 * rounded to fit instead, as a spreadsheet does). Merged cells are left out: they span more than one column.
 */
function numberWidths(meta: GridMeta, rows: Rows, own: (col: number) => number): Map<number, number> {
    const merges = mergesOf(meta.merges);
    const need = new Map<number, number>();
    for (const [row, cells] of rows) {
        for (const [col, cell] of cells) {
            const key = cellKey(row, col);
            if (!cell.text || cell.pending || !isNumberText(cell.text) || merges.anchors.has(key) || merges.covered.has(key)) continue;
            const px = fontPx(styleOf(meta, cell));
            if (!fitNumber(cell.text, own(col), px).startsWith('#')) continue;
            need.set(col, Math.max(need.get(col) ?? 0, textPx(cell.text, px, DIGIT_EM)));
        }
    }
    return need;
}

/** The header rows: the frozen ones, else row 1 when it holds text and no numbers. */
function headerRows(meta: GridMeta, rows: Rows): number[] {
    const frozen = meta.frozen?.rows ?? 0;
    if (frozen > 0) return Array.from({ length: frozen }, (_, i) => i + 1);
    const first = [...(rows.get(1)?.values() ?? [])].filter((c) => c.text);
    return first.length > 1 && first.every((c) => !isNumberText(c.text)) ? [1] : [];
}

/** A header row's text that is cut in its column: too wide, and it cannot run on (a neighbour holds something, or it wraps). */
function cutInRow(meta: GridMeta, cells: ReadonlyMap<number, GridCell> | undefined, width: (col: number) => number): boolean {
    for (const [col, cell] of cells ?? []) {
        if (!cell.text || isNumberText(cell.text)) continue;
        const style = styleOf(meta, cell);
        const blocked = Boolean(cells?.get(col + 1)?.text) || style?.wrap === true;
        if (blocked && textPx(cell.text, fontPx(style), LETTER_EM) > width(col)) return true;
    }
    return false;
}

/** Per column, the width the longest word of its header needs (a word is never broken over two lines). */
function headerWordWidths(meta: GridMeta, rows: Rows, headers: readonly number[]): Map<number, number> {
    const need = new Map<number, number>();
    for (const row of headers) {
        for (const [col, cell] of rows.get(row) ?? []) {
            if (!cell.text || isNumberText(cell.text)) continue;
            const longest = cell.text.split(' ').reduce((a, w) => (w.length > a.length ? w : a), '');
            need.set(col, Math.max(need.get(col) ?? 0, textPx(longest, fontPx(styleOf(meta, cell)), LETTER_EM)));
        }
    }
    return need;
}

/** Whether the workbook leaves a column at its default width (it gives it no width of its own). */
function unsized(meta: GridMeta, col: number): boolean {
    const set = meta.columns.find((c) => c.column === col);
    return !set || set.width === (meta.defaultWidth ?? DEFAULT_COL_W);
}

/**
 * Per column the workbook gives no width, the width its longest body text needs where the next cell holds something
 * (that text cannot run on). Numbers, merged cells, wrapped text and the header rows (they wrap) are left out.
 */
function textWidths(meta: GridMeta, rows: Rows, headers: readonly number[]): Map<number, number> {
    const merges = mergesOf(meta.merges);
    const need = new Map<number, number>();
    for (const [row, cells] of rows) {
        if (headers.includes(row)) continue;
        for (const [col, cell] of cells) {
            const key = cellKey(row, col);
            if (!cell.text || cell.pending || isNumberText(cell.text) || !cells.get(col + 1)?.text || !unsized(meta, col)) continue;
            const style = styleOf(meta, cell);
            if (style?.wrap || merges.anchors.has(key) || merges.covered.has(key)) continue;
            need.set(col, Math.max(need.get(col) ?? 0, textPx(cell.text, fontPx(style), LETTER_EM)));
        }
    }
    return need;
}

/** Draw each column at least as wide as asked (never past `cap`, never a hidden one); true when one was widened. */
function widen(columns: Map<number, number>, needs: Map<number, number>, own: (col: number) => number, cap = MAX_FIT_PX): boolean {
    let widened = false;
    for (const [col, need] of needs) {
        const width = columns.get(col) ?? own(col);
        if (own(col) <= 0 || need <= width || width >= cap) continue;
        columns.set(col, Math.min(cap, need));
        widened = true;
    }
    return widened;
}

export interface DisplayFit {
    /** The sheet's layout as the grid draws it. */
    meta: GridMeta;
    /** Header rows drawn two lines high, whose text wraps. */
    wrapRows: ReadonlySet<number>;
}

export function fitForDisplay(meta: GridMeta, rows: Rows): DisplayFit {
    const own = ownWidth(meta);
    const columns = new Map(meta.columns.map((c) => [c.column, c.width]));
    const headers = headerRows(meta, rows);
    const numbers = widen(columns, numberWidths(meta, rows, own), own);
    const words = widen(columns, headerWordWidths(meta, rows, headers), own);
    const texts = widen(columns, textWidths(meta, rows, headers), own, MAX_TEXT_FIT_PX);
    const widened = numbers || words || texts;
    const width = (col: number) => columns.get(col) ?? own(col);
    const base = meta.defaultHeight && meta.defaultHeight > 0 ? meta.defaultHeight : DEFAULT_ROW_PT;
    const heights: Record<string, number> = { ...meta.heights };
    const wrapRows = new Set<number>();
    for (const row of headers) {
        if (!cutInRow(meta, rows.get(row), width)) continue;
        wrapRows.add(row);
        heights[String(row)] = Math.max(heights[String(row)] ?? base, base * 2);
    }
    if (!widened && !wrapRows.size) return { meta, wrapRows };
    return { meta: { ...meta, columns: [...columns].map(([column, w]) => ({ column, width: w })), heights }, wrapRows };
}

/** The grid's geometry as drawn (fitForDisplay), and the header rows that wrap. */
export function fittedGeometry(meta: GridMeta, rows: Rows): { g: GridGeometry; wrapRows: ReadonlySet<number> } {
    const fit = fitForDisplay(meta, rows);
    return { g: geometryOf(fit.meta), wrapRows: fit.wrapRows };
}
