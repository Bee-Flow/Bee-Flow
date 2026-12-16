// A workbook's sheet in the file panel: the panel's own read-only grid (column letters, row numbers,
// the cells' text with their formatting, merges, frozen panes, column widths), drawn only for the
// rows on screen, with the sheet tabs at the bottom. Selecting (gridSelection.ts): click a cell,
// drag a range, click a column or row header, the corner for the whole sheet; Shift extends, Ctrl / Cmd adds. The
// grid is a Tab stop (Tab leaves it): on focus the active cell shows at once (where it was, else the first used cell)
// and its address is announced; the keys move as in a spreadsheet (gridKeys.ts), Enter asks about the selection; Escape is
// the panel's. "Ask" sits beside the last selected block where it covers no data, else in the column-letter row
// (askPlace.ts); the ranges a change touched are outlined, the grid scrolls to the first of them, and a sheet changed
// as a whole (or a change on another sheet) outlines its tab.
import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { GridCell } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import { ASK_BUTTON_CLASS } from '../overlayParts';
import { cellRange, columnName, inRange, parseSheetRef, type Cell, type CellRange } from './cellRefs';
import { itemsOf, rangesOf, type GridSel } from './gridSelection';
import { fittedGeometry } from './displayFit';
import { HEADER_H, mergesOf, ROW_H, visibleRows, type GridGeometry, type GridMeta } from './gridLayout';
import { GridRow, HeaderRow, SheetTabs, type RowLook } from './SheetRows';
import { flashedSheets, keyScrollTop, scrollToBlock, type GridView } from './gridFlash';
import { navKey, originOf, type NavContext } from './gridKeys';
import { askPlace, ASK_BOX, type AskPlace } from './askPlace';
import { visibleColumns } from './gridViewport';
import { useGridPointer } from './useGridPointer';

export interface SheetGridProps {
    meta: GridMeta;
    cells: ReadonlyMap<number, Map<number, GridCell>>;
    /** Everything selected in the file (blocks on other sheets are kept). */
    selected: readonly SelectedItem[];
    flash: readonly string[];
    selectable: boolean;
    onSelect: (items: SelectedItem[]) => void;
    onAsk: () => void;
    /** The rows on screen changed: load what they need. */
    onRows: (first: number, last: number) => void;
    onSheet: (name: string) => void;
    floatingAsk?: boolean;
}

const box = (width: number, height: number): CSSProperties => ({ width, height });
const askAt = (left: number, top: number): CSSProperties => ({ left, top });

function useViewport(scroller: RefObject<HTMLDivElement | null>) {
    const [view, setView] = useState<GridView>({ top: 0, left: 0, height: 0, width: 0 });
    useEffect(() => {
        const el = scroller.current;
        if (!el) return;
        const measure = () => setView({ top: el.scrollTop, left: el.scrollLeft, height: el.clientHeight, width: el.clientWidth });
        measure();
        const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        resize?.observe(el);
        el.addEventListener('scroll', measure);
        return () => { resize?.disconnect(); el.removeEventListener('scroll', measure); };
    }, [scroller]);
    return view;
}

/** After a change, the first changed block on this sheet is scrolled into view. */
function useScrollToChange(scroller: RefObject<HTMLDivElement | null>, g: GridGeometry, first: CellRange | undefined) {
    const go = useEffectEvent(() => {
        const el = scroller.current;
        if (!el || !first) return;
        const to = scrollToBlock(g, first, { top: el.scrollTop, left: el.scrollLeft, height: el.clientHeight, width: el.clientWidth });
        if (to) el.scrollTo?.(to);
    });
    const key = first ? `${first.top}:${first.left}` : '';
    useEffect(() => { if (key) go(); }, [key]);
}

type Cursor = Pick<GridSel, 'anchor' | 'active'>;
const NO_CURSOR: Cursor = Object.freeze({ anchor: null, active: null }) as Cursor;

/** The cursor of each sheet, so coming back to a sheet (or to the grid) finds the active cell where it was. */
function useCursor(sheet: string): [Cursor, (c: Cursor) => void] {
    const [cursors, setCursors] = useState<Record<string, Cursor>>({});
    return [cursors[sheet] ?? NO_CURSOR, (c) => setCursors((all) => ({ ...all, [sheet]: c }))];
}

/** Brings the active cell into view after a key moved it (rows half way down, columns just in view). */
function keepInView(el: HTMLDivElement | null, g: GridGeometry, cell: Cell): void {
    if (!el) return;
    const top = keyScrollTop(g, cell.row, { top: el.scrollTop, height: el.clientHeight });
    const side = scrollToBlock(g, cellRange(cell), { top: el.scrollTop, left: el.scrollLeft, height: el.clientHeight, width: el.clientWidth });
    const left = side && side.left !== el.scrollLeft ? side.left : null;
    if (top !== null || left !== null) el.scrollTo?.({ top: top ?? el.scrollTop, ...(left === null ? {} : { left }) });
}

/** Where "ask" goes for the last selected block: never over a selected cell or a cell with something in it. */
function askAtBlock(g: GridGeometry, view: GridView, ranges: readonly CellRange[], textAt: (row: number, col: number) => string): AskPlace | null {
    const block = ranges[ranges.length - 1];
    if (!block) return null;
    const place = askPlace(g, block, (r, c) => Boolean(textAt(r, c)) || ranges.some((x) => inRange(x, r, c)));
    if (!view.width || !view.height) return place;
    const x = place.left - view.left;
    const y = place.top - view.top;
    if (x < 0 || y < HEADER_H || x + ASK_BOX.w > view.width || y + ASK_BOX.h > view.height) return { ...place, where: 'header' };
    return place;
}

/** "Ask about this" beside the block; for a block surrounded by data it stands in the bar under the sheet instead. */
function AskButton({ place, onAsk, label }: { place: AskPlace; onAsk: () => void; label: string }) {
    const inBar = place.where === 'header';
    return (
        <button type="button" className={`${ASK_BUTTON_CLASS} ${inBar ? 'static! shrink-0 shadow-none!' : ''}`} style={inBar ? undefined : askAt(place.left, place.top)}
            data-testid="ask-for-change" data-place={place.where} onPointerDown={(e) => e.stopPropagation()} onClick={onAsk}>
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {label}
        </button>
    );
}

/** The live line that tells a screen reader which cell is active: "C3 Installatie". */
function useAnnounce(textAt: (row: number, col: number) => string): [string, (c: Cell) => void] {
    const { t } = useTranslation();
    const [said, setSaid] = useState('');
    const say = (c: Cell) => {
        const text = textAt(c.row, c.col);
        const cell = `${columnName(c.col)}${c.row}`;
        setSaid(text ? t('chat_file_grid.active_cell', '{cell} {text}', { cell, text }) : t('chat_file_grid.active_cell_empty', '{cell} empty', { cell }));
    };
    return [said, say];
}

/** Fetch only currently visible row windows. Frozen rows stay above the scrolling body. */
function useRows(g: GridGeometry, view: GridView, onRows: SheetGridProps['onRows']) {
    const { first, last } = visibleRows(g, view.top, view.height);
    useEffect(() => { onRows(first, last); }, [onRows, first, last]);
    const frozenCount = Math.min(g.frozenRows, g.rowAt(view.height || 600));
    const frozen = Array.from({ length: frozenCount }, (_, i) => i + 1);
    const body = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    return { first, frozen, body };
}

export default function SheetGrid(p: SheetGridProps) {
    const { t } = useTranslation();
    const { meta } = p;
    // Dates and amounts that do not fit are drawn in a wider column, a cut header on two lines (display only).
    const { g, wrapRows } = useMemo(() => fittedGeometry(meta, p.cells), [meta, p.cells]);
    const scroller = useRef<HTMLDivElement>(null);
    const flash = rangesOf(meta.sheet, p.flash);
    useScrollToChange(scroller, g, flash[0]);
    const scroll = useViewport(scroller);
    const [cursor, setCursor] = useCursor(meta.sheet);
    const textAt = (row: number, col: number) => p.cells.get(row)?.get(col)?.text ?? '';
    const [said, say] = useAnnounce(textAt);
    const ranges = rangesOf(meta.sheet, p.selected.map((i) => i.ref));
    const { first, frozen, body } = useRows(g, scroll, p.onRows);

    const apply = (fn: (sel: GridSel) => GridSel) => {
        if (!p.selectable) return;
        const next = fn({ ranges, ...cursor });
        setCursor({ anchor: next.anchor, active: next.active });
        if (next.active) say(next.active);
        const elsewhere = p.selected.filter((i) => parseSheetRef(i.ref)?.sheet !== meta.sheet);
        p.onSelect([...elsewhere, ...itemsOf(meta.sheet, next.ranges)]);
    };
    const pointer = useGridPointer(apply, g, meta.sheet, p.selectable);
    const onFocus = (e: FocusEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        const active = cursor.active ?? originOf(p.cells);
        if (!cursor.active) setCursor({ anchor: active, active });
        say(active);
    };
    const nav: NavContext = {
        rows: g.rows, columns: g.columns, usedRows: meta.size.rows, usedCols: meta.size.columns,
        page: Math.max(1, Math.floor((scroll.height || 600) / ROW_H) - 2), origin: originOf(p.cells), filled: (r, c) => Boolean(textAt(r, c)),
    };
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter') {
            // With nothing selected the question is about the whole file: the chat's box takes it.
            if (p.selected.length || p.selectable) { e.preventDefault(); p.onAsk(); }
            return;
        }
        const next = p.selectable ? navKey({ ranges, ...cursor }, e.key, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey }, nav) : null;
        if (!next) return;
        e.preventDefault();
        apply(() => next);
        if (next.active) keepInView(scroller.current, g, next.active);
    };
    const columns = visibleColumns(g, scroll.left, scroll.width);
    const merges = useMemo(() => mergesOf(meta.merges), [meta.merges]);
    const look: RowLook = { g, columns, merges, styles: meta.styles, ranges, flash, active: cursor.active, wrapRows };
    const place = p.floatingAsk !== false && p.selected.length > 0 ? askAtBlock(g, scroll, ranges, textAt) : null;
    const ask: ReactNode = place ? <AskButton place={place} onAsk={p.onAsk} label={t('chat_file_panel.ask_about', 'Ask about this')} /> : null;
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="sheet-grid">
            <div className="relative flex min-h-0 flex-1 flex-col">
                <div ref={scroller} role="grid" aria-rowcount={g.rows + 1} aria-colcount={g.columns + 1} tabIndex={0} aria-multiselectable="true"
                    aria-label={t('chat_file_viewer.grid_label', 'Sheet {sheet}. Arrow keys move, Shift extends, Enter asks about it.', { sheet: meta.sheet })}
                    className="peer relative min-h-0 flex-1 select-none overflow-auto bg-[#ffffff] text-[12px] text-[#111827] outline-none custom-scrollbar"
                    onFocus={onFocus} onPointerDown={pointer} onKeyDown={onKeyDown}>
                    <div className="relative" style={box(g.totalWidth, HEADER_H + g.top(g.rows + 1))}>
                        <HeaderRow look={look} />
                        {frozen.map((row) => <GridRow key={row} look={look} row={row} cells={p.cells.get(row)} stickyTop={HEADER_H + g.top(row)} />)}
                        <div aria-hidden="true" style={box(1, g.top(first) - g.top(g.frozenRows + 1))} />
                        {body.map((row) => <GridRow key={row} look={look} row={row} cells={p.cells.get(row)} stickyTop={null} />)}
                        {place?.where !== 'header' && ask}
                    </div>
                </div>
                {/* The keyboard focus ring, a layer over the grid: drawn on the grid itself the sticky headers cover it. */}
                <div aria-hidden="true" data-testid="grid-focus-ring"
                    className="pointer-events-none absolute inset-0 z-40 hidden shadow-[inset_0_0_0_2px_#1d4ed8,inset_0_0_0_3px_#ffffff] peer-focus-visible:block" />
            </div>
            <div className="sr-only" aria-live="polite" data-testid="grid-active-cell">{said}</div>
            <SheetTabs sheets={meta.sheets} current={meta.sheet} onSheet={p.onSheet} flashed={flashedSheets(meta.sheet, p.flash)}
                end={place?.where === 'header' ? ask : null} />
        </div>
    );
}
