// The rows the panel's grid draws: the header with column letters, and rows of cells with their row
// number in front. Frozen rows stick under the header, frozen columns next to the row numbers.
// Cells are a white sheet whatever the theme: the workbook's own colours assume one.
import type { CSSProperties } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import type { GridCell, GridStyle } from '@/api/queries/filePreviews';
import { columnName, inRange, type CellRange, type Cell } from './cellRefs';
import { cellCss, cellKey, HEADER_H, ROW_H, ROWNUM_W, type GridGeometry, type Merges } from './gridLayout';

export interface RowLook {
    g: GridGeometry;
    merges: Merges;
    styles: readonly GridStyle[];
    ranges: readonly CellRange[];
    flash: readonly CellRange[];
    active: Cell | null;
}

const rowBox = (width: number, top: number | null, height = ROW_H): CSSProperties => (top === null ? { width, height } : { width, height, top });
/** A box of the grid in px; `left` for one that sticks to the left edge. */
const sized = (width: number | undefined, height: number, left?: number): CSSProperties => (left === undefined ? { width, height } : { width, height, left });
const LINE = 'border-b border-r border-[#e5e7eb]';
const HEAD = `${LINE} flex shrink-0 select-none items-center justify-center bg-[#f3f4f6] text-[11px] text-[#4b5563]`;

export function HeaderRow({ look }: { look: RowLook }) {
    const { t } = useTranslation();
    const { g } = look;
    const cols = Array.from({ length: g.columns }, (_, i) => i + 1).filter((c) => (g.widths[c] ?? 0) > 0);
    const picked = (c: number) => look.ranges.some((r) => c >= r.left && c <= r.right);
    return (
        <div role="row" className="sticky top-0 z-30 flex" style={rowBox(g.totalWidth, 0)}>
            <div className={`${HEAD} sticky left-0 z-10`} style={sized(ROWNUM_W, HEADER_H, 0)} aria-hidden="true" />
            {cols.map((c) => (
                <div key={c} role="columnheader" data-colhead={c} aria-label={t('chat_file_viewer.column_header', 'Column {column}', { column: columnName(c) })}
                    className={`${HEAD} cursor-pointer ${picked(c) ? 'bg-[#dbeafe] text-[#1e3a8a]' : ''} ${c <= g.frozenCols ? 'sticky z-10' : ''}`}
                    style={sized(g.widths[c], HEADER_H, c <= g.frozenCols ? g.lefts[c] ?? 0 : undefined)}>
                    {columnName(c)}
                </div>
            ))}
        </div>
    );
}

function cellClass(look: RowLook, row: number, col: number): string {
    const selected = look.ranges.some((r) => inRange(r, row, col));
    const flashing = look.flash.some((r) => inRange(r, row, col));
    const active = look.active?.row === row && look.active?.col === col;
    return [
        `${LINE} flex shrink-0 items-center overflow-hidden whitespace-nowrap px-1`,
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
    const frozen = col <= g.frozenCols;
    // A formula the server could not compute shows its formula in grey, not in the cell's own colour.
    if (cell?.pending) css.color = undefined;
    return { css: frozen ? { ...css, left: g.lefts[col] } : css, merged: Boolean(merge), frozen };
}

function CellView({ look, row, col, cell }: { look: RowLook; row: number; col: number; cell: GridCell | undefined }) {
    const { t } = useTranslation();
    const { css, merged, frozen } = cellBox(look, row, col, cell);
    const pending = cell?.pending === true;
    const classes = [cellClass(look, row, col), frozen ? 'sticky z-10' : '', merged ? 'relative z-[5] self-start' : '', css.backgroundColor ? '' : 'bg-[#ffffff]', pending ? 'italic text-[#6b7280]' : ''];
    return (
        <div role="gridcell" aria-selected={look.ranges.some((r) => inRange(r, row, col))} data-row={row} data-col={col}
            title={pending ? t('chat_file_grid.pending_formula', 'Calculated when the file is opened in Excel') : undefined}
            className={classes.filter(Boolean).join(' ')} style={css}>
            {cell?.text ?? ''}
        </div>
    );
}

export function GridRow({ look, row, cells, stickyTop }: { look: RowLook; row: number; cells: Map<number, GridCell> | undefined; stickyTop: number | null }) {
    const { t } = useTranslation();
    const { g } = look;
    const picked = look.ranges.some((r) => row >= r.top && row <= r.bottom);
    const cols = Array.from({ length: g.columns }, (_, i) => i + 1).filter((c) => (g.widths[c] ?? 0) > 0);
    return (
        <div role="row" className={`flex overflow-hidden ${stickyTop === null ? '' : 'sticky z-20'}`} style={rowBox(g.totalWidth, stickyTop, g.height(row))}>
            <div role="rowheader" data-rowhead={row} aria-label={t('chat_file_viewer.row_header', 'Row {row}', { row })}
                className={`${HEAD} sticky left-0 z-10 cursor-pointer ${picked ? 'bg-[#dbeafe] text-[#1e3a8a]' : ''}`} style={sized(ROWNUM_W, g.height(row), 0)}>
                {row}
            </div>
            {cols.map((c) => (look.merges.covered.has(cellKey(row, c))
                ? <div key={c} className="shrink-0" style={sized(g.widths[c], g.height(row))} aria-hidden="true" />
                : <CellView key={c} look={look} row={row} col={c} cell={cells?.get(c)} />))}
        </div>
    );
}

export function SheetTabs({ sheets, current, onSheet, flashed }: { sheets: ReadonlyArray<{ name: string; hidden?: boolean }>; current: string; onSheet: (name: string) => void; flashed?: ReadonlySet<string> }) {
    const { t } = useTranslation();
    const shown = sheets.filter((s) => !s.hidden);
    if (shown.length === 0) return null;
    const names = shown.map((s) => s.name);
    // One Tab stop (the sheet on screen); the arrow keys, Home and End move between the sheets.
    return (
        <div role="tablist" aria-label={t('chat_file_viewer.sheet_tabs', 'Sheets')}
            className="flex shrink-0 gap-1 overflow-x-auto border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-1 custom-scrollbar">
            {shown.map((s) => (
                <button key={s.name} type="button" role="tab" aria-selected={s.name === current} onClick={() => onSheet(s.name)}
                    tabIndex={s.name === current ? 0 : -1} data-roving onKeyDown={(e) => onRovingKeyDown(e, names, current, onSheet)}
                    data-flash={flashed?.has(s.name) || undefined}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${s.name === current ? 'bg-[var(--bg-primary)] font-semibold text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'} ${flashed?.has(s.name) ? 'outline outline-2 -outline-offset-2 outline-[#15803d] motion-safe:animate-pulse' : ''}`}>
                    {s.name}
                </button>
            ))}
        </div>
    );
}
