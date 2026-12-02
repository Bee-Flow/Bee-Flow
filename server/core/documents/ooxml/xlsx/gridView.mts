/**
 * The 'xlsx.grid' worker job: one sheet of a workbook as plain data for the file panel's
 * read-only grid, a window of rows at a time (shape in OFFICE-FILES-XLSX-API.md "xlsx.grid").
 *
 *   run(pkg, { sheet?, rowsFrom?, rowsTo? }) -> { result: GridResult }
 *
 * Every cell with a value or a visible look (fill, border) in the window: its displayed text
 * (./displayValue.mts), formula, font, colours, alignment (General resolved: numbers and dates
 * right, booleans and errors centred), wrapping and borders; column widths and row heights in
 * pixels, frozen panes, merges and tables. At most OFFICE_GRID_MAX_ROWS rows per page.
 *
 * Pixels are what Excel shows at 100 %: a column width in characters times the default font's
 * digit width (7 px at 11 pt) plus padding, the default width rounded up to 8 px; heights in
 * points × 96/72. Row and column default styles, conditional formats, pictures and charts are
 * not drawn.
 */
import { rangesOverlap, rangeName, type CellRange } from './cellRef.mts';
import { rawValue, readCell } from './cellRead.mts';
import type { Edge, Look } from './cellLook.mts';
import { displayText } from './displayValue.mts';
import { XlsxDraft } from './draft.mts';
import { frozenPanes } from './inspectSheet.mts';
import { officeGridMaxRows } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import { WorkbookReader, type Worksheet } from './reader.mts';
import { mergedRanges } from './sheetFacts.mts';
import { scanSheet, type CellInfo, type SheetScan } from './sheetScan.mts';
import { sheetTables } from './tables.mts';
import type { SheetEntry } from './workbook.mts';
import { attributeValue, childElements, firstChild } from '../xmlSpans.mts';

export interface GridCell {
    r: number;
    c: number;
    text: string;
    formula?: string;
    bold?: true; italic?: true; underline?: true; strike?: true;
    font?: string; size?: number;
    color?: string; fill?: string;
    align?: 'center' | 'right' | 'justify';
    vAlign?: 'top' | 'center';
    wrap?: true;
    indent?: number;
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', Edge>>;
}

export interface GridSheet {
    name: string;
    index: number;
    rows: number;
    cols: number;
    defaultColWidth: number;
    defaultRowHeight: number;
    colWidths: number[];
    rowHeights: Record<string, number>;
    frozen: { rows: number; cols: number } | null;
    merges: Array<{ ref: string; r: number; c: number; rows: number; cols: number }>;
    tables: Array<{ name: string; ref: string; style: string | null }>;
    window: { rowsFrom: number; rowsTo: number; nextRowsFrom?: number };
    cells: GridCell[];
}

export interface GridResult {
    packageHash: string;
    sheets: Array<{ name: string; index: number; state: SheetEntry['state']; kind: SheetEntry['kind'] }>;
    sheet: GridSheet | null;
    note?: string;
    error?: string;
}

export interface GridArgs {
    sheet?: unknown;
    rowsFrom?: unknown;
    rowsTo?: unknown;
}

/** The pixel width of a stored column width (characters, padding included) at digit width `mdw`. */
export function columnPx(width: number, mdw: number): number {
    return Math.trunc(((256 * width + Math.trunc(128 / mdw)) / 256) * mdw);
}

const pointsToPx = (pt: number): number => Math.round((pt * 96) / 72);

function activeSheet(reader: WorkbookReader): SheetEntry | undefined {
    const root = reader.draft.xml(reader.wb.part).root;
    const view = firstChild(firstChild(root, 'bookViews') ?? root, 'workbookView');
    const active = reader.wb.sheets[Number(view ? attributeValue(view, 'activeTab') ?? 0 : 0)];
    if (active && active.state === 'visible') return active;
    return reader.wb.sheets.find((s) => s.state === 'visible' && s.kind === 'worksheet');
}

function windowOf(args: GridArgs, cap: number): { from: number; to: number } {
    const from = Number.isInteger(Number(args.rowsFrom)) && Number(args.rowsFrom) >= 1 ? Number(args.rowsFrom) : 1;
    const asked = Number.isInteger(Number(args.rowsTo)) && Number(args.rowsTo) >= from ? Number(args.rowsTo) : Number.POSITIVE_INFINITY;
    const capped = cap > 0 ? from + cap - 1 : Number.POSITIVE_INFINITY;
    return { from, to: Math.min(asked, capped) };
}

function alignOf(look: Look, kind: string): GridCell['align'] | undefined {
    const h = look.horizontal;
    if (h === 'center' || h === 'centerContinuous') return 'center';
    if (h === 'right') return 'right';
    if (h === 'justify' || h === 'distributed') return 'justify';
    if (h) return undefined;
    if (kind === 'number' || kind === 'date') return 'right';
    return kind === 'boolean' || kind === 'error' ? 'center' : undefined;
}

function gridCell(cell: CellInfo, reader: WorkbookReader, env: ReturnType<WorkbookReader['envOf']>): GridCell | null {
    const look = reader.looks.of(cell.style);
    const raw = rawValue(cell, env);
    const text = displayText(raw, look, reader.wb.date1904);
    const hasFormula = Boolean(firstChild(cell.el, 'f'));
    if (!text && !look.fill && !look.border && !hasFormula) return null;
    const out: GridCell = { r: cell.row, c: cell.col, text };
    if (hasFormula) {
        const formula = readCell(cell, env).formula;
        if (formula) out.formula = `=${formula}`;
    }
    return withLook(out, look, alignOf(look, raw.kind));
}

/** The cell with the parts of its look the grid draws. */
function withLook(out: GridCell, look: Look, align: GridCell['align'] | undefined): GridCell {
    for (const key of ['bold', 'italic', 'underline', 'strike', 'wrap'] as const) if (look[key]) out[key] = true;
    const extra: Partial<GridCell> = {
        font: look.font, size: look.size, color: look.color, fill: look.fill, align,
        vAlign: look.vertical === 'top' || look.vertical === 'center' ? look.vertical : undefined, indent: look.indent, border: look.border,
    };
    for (const [key, value] of Object.entries(extra)) if (value !== undefined) (out as unknown as Record<string, unknown>)[key] = value;
    return out;
}

function sizes(scan: SheetScan, reader: WorkbookReader, cols: number): Pick<GridSheet, 'defaultColWidth' | 'defaultRowHeight' | 'colWidths'> {
    const font = reader.looks.defaultFont;
    const mdw = Math.max(5, Math.round((7 * font.size) / 11));
    const format = firstChild(scan.root, 'sheetFormatPr');
    const stored = format ? Number(attributeValue(format, 'defaultColWidth')) : Number.NaN;
    const base = format ? Number(attributeValue(format, 'baseColWidth') ?? 8) : 8;
    const defaultColWidth = stored > 0 ? columnPx(stored, mdw) : Math.ceil((base * mdw + 5) / 8) * 8;
    const rowPt = format ? Number(attributeValue(format, 'defaultRowHeight')) : Number.NaN;
    const defaultRowHeight = pointsToPx(rowPt > 0 ? rowPt : (15 * font.size) / 11);
    const colWidths = new Array<number>(cols).fill(defaultColWidth);
    const list = firstChild(scan.root, 'cols');
    for (const el of list ? childElements(list, 'col') : []) {
        const min = Number(attributeValue(el, 'min'));
        const max = Math.min(cols, Number(attributeValue(el, 'max')));
        const hidden = ['1', 'true'].includes(attributeValue(el, 'hidden') ?? '');
        const width = Number(attributeValue(el, 'width'));
        for (let c = min; c <= max; c += 1) colWidths[c - 1] = hidden ? 0 : width > 0 ? columnPx(width, mdw) : defaultColWidth;
    }
    return { defaultColWidth, defaultRowHeight, colWidths };
}

function extentOf(scan: SheetScan, merges: readonly CellRange[]): { rows: number; cols: number } {
    let rows = scan.used?.bottom ?? 0;
    let cols = scan.used?.right ?? 0;
    for (const m of merges) {
        rows = Math.max(rows, m.bottom);
        cols = Math.max(cols, m.right);
    }
    return { rows, cols };
}

function sheetGrid(reader: WorkbookReader, entry: Worksheet, args: GridArgs): GridSheet {
    const win = windowOf(args, officeGridMaxRows());
    const scan = scanSheet(reader.draft.text(entry.part), { partName: entry.part, wantRow: (r) => r >= win.from && r <= win.to });
    const merges = mergedRanges(scan);
    const { rows, cols } = extentOf(scan, merges);
    const to = Math.min(win.to, Math.max(rows, win.from));
    const env = reader.envOf(scan);
    const cells: GridCell[] = [];
    const rowHeights: Record<string, number> = {};
    const dims = sizes(scan, reader, cols);
    for (const r of [...scan.rows.keys()].sort((a, b) => a - b)) {
        const row = scan.rows.get(r);
        if (!row) continue;
        const hidden = ['1', 'true'].includes(attributeValue(row.el, 'hidden') ?? '');
        const ht = Number(attributeValue(row.el, 'ht'));
        const px = hidden ? 0 : ht > 0 ? pointsToPx(ht) : dims.defaultRowHeight;
        if (px !== dims.defaultRowHeight) rowHeights[String(r)] = px;
        for (const cell of row.cells) {
            const out = gridCell(cell, reader, env);
            if (out) cells.push(out);
        }
    }
    const frozen = frozenPanes(scan);
    const window: GridSheet['window'] = { rowsFrom: win.from, rowsTo: to };
    if (to < rows) window.nextRowsFrom = to + 1;
    const span: CellRange = { top: win.from, bottom: to, left: 1, right: Math.max(1, cols) };
    return {
        name: entry.name, index: entry.index, rows, cols, ...dims, rowHeights,
        frozen: frozen ? { rows: frozen.rows, cols: frozen.columns } : null,
        merges: merges.filter((m) => rangesOverlap(m, span)).map((m) => ({ ref: rangeName(m), r: m.top, c: m.left, rows: m.bottom - m.top + 1, cols: m.right - m.left + 1 })),
        tables: sheetTables(reader.draft, entry.part).map((t) => {
            const info = firstChild(reader.draft.xml(t.part).root, 'tableStyleInfo');
            return { name: t.displayName, ref: rangeName(t.ref), style: (info && attributeValue(info, 'name')) ?? null };
        }),
        window, cells,
    };
}

/** The grid of one sheet of the workbook in `reader`. */
export function gridView(reader: WorkbookReader, args: GridArgs, packageHash = ''): GridResult {
    const sheets = reader.wb.sheets.map((s) => ({ name: s.name, index: s.index, state: s.state, kind: s.kind }));
    const base = { packageHash, sheets };
    const asked = args.sheet === undefined || args.sheet === null || args.sheet === '' ? activeSheet(reader)?.name : args.sheet;
    if (asked === undefined) return { ...base, sheet: null, note: 'This workbook has no visible sheet with cells.' };
    const entry = reader.worksheet(asked);
    if (typeof entry === 'string') {
        return entry.startsWith('There is no sheet') ? { ...base, sheet: null, error: entry } : { ...base, sheet: null, note: entry };
    }
    return { ...base, sheet: sheetGrid(reader, entry, args) };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: GridResult } {
    if (pkg.format.family !== 'spreadsheet') return { result: { packageHash: pkg.sourceHash, sheets: [], sheet: null, error: 'This file is not an Excel workbook.' } };
    return { result: gridView(new WorkbookReader(new XlsxDraft(pkg)), (args ?? {}) as GridArgs, pkg.sourceHash) };
}
