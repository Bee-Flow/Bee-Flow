// The rows the panel's grid draws: the header with column letters (its corner takes the whole sheet), and rows of
// cells with their row number in front. Frozen rows stick under the header, frozen columns next to the row numbers.
// Text runs on over empty neighbours and numbers are fitted to their column (cellOverflow.ts); the full text is the
// cell's title and, where the cell shows something else, its accessible name. The active cell shows its whole text.
// Cells are a white sheet whatever the theme: the workbook's own colours assume one.
import type { CSSProperties, ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import type { GridCell, GridStyle } from '@/api/queries/filePreviews';
import { rowColumns, type ColumnWindow } from './gridViewport';
import { columnName, inRange, type CellRange, type Cell } from './cellRefs';
import { cellCss, cellKey, HEADER_H, ROW_H, ROWNUM_W, type GridGeometry, type Merges } from './gridLayout';
import { fitNumber, isNumberText, spillOf, type Spill } from './cellOverflow';

export interface RowLook {
    g: GridGeometry;
    columns: ColumnWindow;
    merges: Merges;
    styles: readonly GridStyle[];
    ranges: readonly CellRange[];
    flash: readonly CellRange[];
    active: Cell | null;
    /** Header rows drawn two lines high: their text wraps (displayFit.ts). */
    wrapRows?: ReadonlySet<number>;
}

const rowBox = (width: number, top: number | null, height = ROW_H): CSSProperties => (top === null ? { width, height } : { width, height, top });
/** A box of the grid in px; `left` for one that sticks to the left edge. */
const sized = (width: number | undefined, height: number, left?: number): CSSProperties => (left === undefined ? { width, height } : { width, height, left });
const LINE = 'border-b border-r border-[#e5e7eb]';
const HEAD = `${LINE} flex shrink-0 select-none items-center justify-center bg-[#f3f4f6] text-[11px] text-[#4b5563]`;
/** The grid's text size in px for a size in pt (12 px for the usual 11 pt). */
const fontPx = (size: number | undefined) => (size ? Math.round((size * 12) / 11) : 12);
/** The box of text that runs on over its neighbours, in the cell's own px. */
const spillBox = (spill: Spill, width: number, height: number): CSSProperties => ({ left: -spill.left, width: width + spill.left + spill.right, height, lineHeight: `${height}px` });

/** Cells are flex items. Reserve the exact space of columns outside the viewport. */
function drawColumns(g: GridGeometry, cols: number[], cell: (col: number) => ReactNode) {
    const nodes: ReactNode[] = [];
    let left = ROWNUM_W;
    for (const col of cols) {
        const x = g.lefts[col] ?? left;
        if (x > left) nodes.push(<div key={-col} className="shrink-0" style={{ width: x - left }} aria-hidden="true" />);
        nodes.push(cell(col));
        left = x + (g.widths[col] ?? 0);
    }
    return nodes;
}

export function HeaderRow({ look }: { look: RowLook }) {
    const { t } = useTranslation();
    const { g } = look;
    const cols = [...look.columns.fixed, ...look.columns.body];
    const picked = (c: number) => look.ranges.some((r) => c >= r.left && c <= r.right);
    return (
        <div role="row" className="sticky top-0 z-30 flex" style={rowBox(g.totalWidth, 0)} data-grid-header>
            <div role="columnheader" data-corner aria-label={t('chat_file_grid.select_sheet', 'Select the whole sheet')}
                className={`${HEAD} sticky left-0 z-10 cursor-pointer hover:bg-[#e5e7eb]`} style={sized(ROWNUM_W, HEADER_H, 0)} />
            {drawColumns(g, cols, (c) => (
                <div key={c} role="columnheader" aria-colindex={c + 1} data-colhead={c} aria-label={t('chat_file_viewer.column_header', 'Column {column}', { column: columnName(c) })}
                    className={`${HEAD} cursor-pointer ${picked(c) ? 'bg-[#dbeafe] text-[#1e3a8a]' : ''} ${c <= g.frozenCols ? 'sticky z-10' : ''}`}
                    style={sized(g.widths[c], HEADER_H, c <= g.frozenCols ? g.lefts[c] ?? 0 : undefined)}>
                    {columnName(c)}
                </div>
            ))}
        </div>
    );
}

/** `open`: the cell's text may show past its edges (running on, or the active cell's whole text). */
function cellClass(look: RowLook, row: number, col: number, open: boolean): string {
    const selected = look.ranges.some((r) => inRange(r, row, col));
    const flashing = look.flash.some((r) => inRange(r, row, col));
    const active = look.active?.row === row && look.active?.col === col;
    return [
        `${LINE} flex shrink-0 items-center whitespace-nowrap px-1 ${open ? 'overflow-visible' : 'overflow-hidden'}`,
        selected ? 'shadow-[inset_0_0_0_9999px_rgba(29,78,216,0.14)]' : '',
        active ? 'outline outline-2 -outline-offset-2 outline-[#1d4ed8]' : '',
        flashing ? 'outline outline-2 -outline-offset-2 outline-[#15803d] motion-safe:animate-pulse' : '',
    ].filter(Boolean).join(' ');
}

/** The box of a cell (a merge covers its whole block) and its look as CSS. */
function cellBox(look: RowLook, row: number, col: number, cell: GridCell | undefined): { css: CSSProperties; merged: boolean; frozen: boolean } {
    const { g } = look;
    const merge = look.merges.anchors.get(cellKey(row, col));
    const width = merge ? g.widths.slice(merge.left, merge.right + 1).reduce((a, b) => a + b, 0) : g.widths[col] ?? 0;
    const height = merge ? g.top(merge.bottom + 1) - g.top(merge.top) : g.height(row);
    const css = cellCss(cell?.style === undefined ? undefined : look.styles[cell.style], { width, height }, { bar: cell?.bar });
    // A wide merge occupies only the anchor's slot. The covered slots follow it.
    if (merge) css.marginRight = (g.widths[col] ?? 0) - width;
    const frozen = col <= g.frozenCols;
    // A formula the server could not compute shows its formula in grey, not in the cell's own colour.
    if (cell?.pending) css.color = undefined;
    return { css: frozen ? { ...css, left: g.lefts[col] } : css, merged: Boolean(merge), frozen };
}

/** The text a cell shows in its own box: a number fitted to the column, anything else as it is. */
function shownText(look: RowLook, cell: GridCell | undefined, width: number): string {
    const text = cell?.text ?? '';
    if (!text || cell?.pending || !isNumberText(text)) return text;
    const style = cell?.style === undefined ? undefined : look.styles[cell.style];
    return fitNumber(text, width, fontPx(style?.size));
}

/** What a cell shows: its text, a number fitted to the column, text running on, or (active) its whole text. */
function cellContent(look: RowLook, row: number, col: number, cells: ReadonlyMap<number, GridCell> | undefined, css: CSSProperties) {
    const cell = cells?.get(col);
    const text = cell?.text ?? '';
    if (!text) return { body: null, text, shown: text, open: false };
    const active = look.active?.row === row && look.active?.col === col;
    const width = Number(css.width) || 0;
    if (active && text) return { body: <span className="relative z-[3] w-max min-w-full bg-inherit pr-1">{text}</span>, text, shown: text, open: true };
    const shown = shownText(look, cell, width);
    const spill = cell?.pending ? null : spillOf({ g: look.g, merges: look.merges, styles: look.styles, cells, row, col });
    const body = cellBody({ spill, wrapRow: look.wrapRows?.has(row) === true, text, shown, width, height: Number(css.height) || ROW_H });
    return { body, text, shown, open: Boolean(spill) };
}

/** A cell's text in its box: running on over its neighbours, wrapped on two lines (a header), or cut at its edge. */
function cellBody(c: { spill: Spill | null; wrapRow: boolean; text: string; shown: string; width: number; height: number }): ReactNode {
    if (c.spill) return <span data-spill className="pointer-events-none absolute top-0 overflow-hidden whitespace-nowrap px-1" style={spillBox(c.spill, c.width, c.height)}>{c.text}</span>;
    if (c.wrapRow && !isNumberText(c.text)) return <span data-wrap className="line-clamp-2 min-w-0 flex-1 whitespace-normal leading-tight">{c.shown}</span>;
    return <span className="min-w-0 flex-1 overflow-hidden">{c.shown}</span>;
}

function CellView({ look, row, col, cells }: { look: RowLook; row: number; col: number; cells: ReadonlyMap<number, GridCell> | undefined }) {
    const { t } = useTranslation();
    const cell = cells?.get(col);
    const { css, merged, frozen } = cellBox(look, row, col, cell);
    const pending = cell?.pending === true;
    const c = cellContent(look, row, col, cells, css);
    const { open } = c;
    const lifted = open ? 'relative z-[2]' : '';
    const classes = [cellClass(look, row, col, open), frozen ? 'sticky z-10' : lifted, merged ? 'relative z-[5] self-start' : '', css.backgroundColor ? '' : 'bg-[#ffffff]', pending ? 'italic text-[#6b7280]' : ''];
    const title = pending ? t('chat_file_grid.pending_formula', 'Calculated when the file is opened in Excel') : c.text || undefined;
    return (
        <div role="gridcell" aria-colindex={col + 1} aria-selected={look.ranges.some((r) => inRange(r, row, col))} data-row={row} data-col={col}
            title={title} aria-label={c.shown !== c.text ? c.text : undefined}
            className={classes.filter(Boolean).join(' ')} style={css}>
            {c.body}
        </div>
    );
}

export function GridRow({ look, row, cells, stickyTop }: { look: RowLook; row: number; cells: Map<number, GridCell> | undefined; stickyTop: number | null }) {
    const { t } = useTranslation();
    const { g } = look;
    const picked = look.ranges.some((r) => row >= r.top && row <= r.bottom);
    const cols = rowColumns(look.columns, g, look.merges, row, cells);
    return (
        <div role="row" aria-rowindex={row + 1} className={`flex ${stickyTop === null ? '' : 'sticky z-20'}`} style={rowBox(g.totalWidth, stickyTop, g.height(row))}>
            <div role="rowheader" data-rowhead={row} aria-label={t('chat_file_viewer.row_header', 'Row {row}', { row })}
                className={`${HEAD} sticky left-0 z-10 cursor-pointer ${picked ? 'bg-[#dbeafe] text-[#1e3a8a]' : ''}`} style={sized(ROWNUM_W, g.height(row), 0)}>
                {row}
            </div>
            {drawColumns(g, cols, (c) => (look.merges.covered.has(cellKey(row, c))
                ? <div key={c} className="shrink-0" style={sized(g.widths[c], g.height(row))} aria-hidden="true" />
                : <CellView key={c} look={look} row={row} col={c} cells={cells} />))}
        </div>
    );
}

interface SheetTabsProps {
    sheets: ReadonlyArray<{ name: string; hidden?: boolean }>;
    current: string;
    onSheet: (name: string) => void;
    flashed?: ReadonlySet<string>;
    /** Drawn at the right of the bar ("ask" for a block surrounded by data: there it covers nothing). */
    end?: ReactNode;
}

/** The bar under the sheet: the sheet tabs, and at its right what `end` holds. */
export function SheetTabs({ sheets, current, onSheet, flashed, end = null }: SheetTabsProps) {
    const { t } = useTranslation();
    const shown = sheets.filter((s) => !s.hidden);
    if (shown.length === 0 && !end) return null;
    const names = shown.map((s) => s.name);
    // One Tab stop (the sheet on screen); the arrow keys, Home and End move between the sheets.
    return (
        <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-1" data-testid="sheet-bar">
            <div role="tablist" aria-label={t('chat_file_viewer.sheet_tabs', 'Sheets')}
                className="flex min-w-0 flex-1 gap-1 overflow-x-auto custom-scrollbar">
                {shown.map((s) => (
                    <button key={s.name} type="button" role="tab" aria-selected={s.name === current} onClick={() => onSheet(s.name)}
                        tabIndex={s.name === current ? 0 : -1} data-roving onKeyDown={(e) => onRovingKeyDown(e, names, current, onSheet)}
                        data-flash={flashed?.has(s.name) || undefined}
                        className={`shrink-0 rounded-md px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${s.name === current ? 'bg-[var(--bg-primary)] font-semibold text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'} ${flashed?.has(s.name) ? 'outline outline-2 -outline-offset-2 outline-[#15803d] motion-safe:animate-pulse' : ''}`}>
                        {s.name}
                    </button>
                ))}
            </div>
            {end}
        </div>
    );
}
