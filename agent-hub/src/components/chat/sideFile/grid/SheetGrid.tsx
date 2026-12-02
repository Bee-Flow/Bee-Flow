// A workbook's sheet in the file panel: the panel's own read-only grid (column letters, row numbers,
// the cells' text with their formatting, merges, frozen panes, column widths), drawn only for the
// rows on screen, with the sheet tabs at the bottom. Selecting (gridSelection.ts): click a cell,
// drag a range, click a column or row header; Shift extends, Ctrl / Cmd adds. The grid is a Tab
// stop (Tab leaves it): the arrow keys move (Shift extends), Enter asks for a change; Escape is the panel's.
// "Ask for a change" sits under the last selected block; the ranges a change touched are outlined, the grid
// scrolls to the first of them, and a sheet changed as a whole (or a change on another sheet) outlines its tab.
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { GridCell } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import { ASK_BUTTON_CLASS } from '../overlayParts';
import { parseCellRef, type Cell, type CellRange } from './cellRefs';
import { arrowKey, clickCell, clickColumn, clickRow, dragTo, itemsOf, rangesOf, type GridSel, type Mods } from './gridSelection';
import { geometryOf, HEADER_H, mergesOf, ROW_H, ROWNUM_W, visibleRows, type GridGeometry, type GridMeta } from './gridLayout';
import { GridRow, HeaderRow, SheetTabs, type RowLook } from './SheetRows';
import { flashedSheets, scrollToBlock } from './gridFlash';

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

const ASK_W = 150;
const box = (width: number, height: number): CSSProperties => ({ width, height });
const askAt = (left: number, top: number): CSSProperties => ({ left, top });

function cellOf(target: EventTarget | null): { row: number; col: number } | { colHead: number } | { rowHead: number } | null {
    const el = target instanceof Element ? target.closest('[data-row][data-col],[data-colhead],[data-rowhead]') : null;
    if (!el) return null;
    const d = (el as HTMLElement).dataset;
    if (d.colhead) return { colHead: Number(d.colhead) };
    if (d.rowhead) return { rowHead: Number(d.rowhead) };
    return { row: Number(d.row), col: Number(d.col) };
}

/** Where "Ask for a change" goes: right under the last block, right-aligned to it. */
function askPosition(g: GridGeometry, r: CellRange | undefined): CSSProperties | null {
    if (!r) return null;
    const right = Math.min(r.right, g.columns);
    const bottom = Math.min(r.bottom, g.rows);
    const edge = (g.lefts[right] ?? ROWNUM_W) + (g.widths[right] ?? 0);
    return askAt(Math.max(ROWNUM_W, edge - ASK_W), HEADER_H + g.top(bottom + 1) + 4);
}

/** The pointer: pressing picks, moving with the button down drags a block. */
function usePointer(apply: (fn: (sel: GridSel) => GridSel) => void) {
    const dragging = useRef(false);
    const down = (e: ReactPointerEvent<HTMLDivElement>, scroller: HTMLDivElement | null) => {
        const hit = cellOf(e.target);
        if (!hit || e.button !== 0) return;
        e.preventDefault();
        scroller?.focus({ preventScroll: true });
        const mods: Mods = { shift: e.shiftKey, add: e.ctrlKey || e.metaKey };
        if ('colHead' in hit) apply((s) => clickColumn(s, hit.colHead, mods));
        else if ('rowHead' in hit) apply((s) => clickRow(s, hit.rowHead, mods));
        else { dragging.current = !mods.add; apply((s) => clickCell(s, hit, mods)); }
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!dragging.current) return;
        const hit = cellOf(e.target);
        if (hit && 'row' in hit) apply((s) => (s.active?.row === hit.row && s.active?.col === hit.col ? s : dragTo(s, hit)));
    };
    useEffect(() => {
        const up = () => { dragging.current = false; };
        window.addEventListener('pointerup', up);
        return () => window.removeEventListener('pointerup', up);
    }, []);
    return { down, move };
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

export default function SheetGrid(p: SheetGridProps) {
    const { t } = useTranslation();
    const { meta } = p;
    const g = geometryOf(meta);
    const scroller = useRef<HTMLDivElement>(null);
    const flash = rangesOf(meta.sheet, p.flash);
    useScrollToChange(scroller, g, flash[0]);
    const [scroll, setScroll] = useState({ top: 0, height: 0 });
    const [cursor, setCursor] = useState<{ anchor: Cell | null; active: Cell | null }>({ anchor: null, active: null });
    const ranges = rangesOf(meta.sheet, p.selected.map((i) => i.ref));
    const { first, last } = visibleRows(g, scroll.top, scroll.height);
    const onRows = p.onRows;
    useEffect(() => { onRows(first, last); }, [onRows, first, last]);

    const apply = (fn: (sel: GridSel) => GridSel) => {
        if (!p.selectable) return;
        const next = fn({ ranges, ...cursor });
        setCursor({ anchor: next.anchor, active: next.active });
        const elsewhere = p.selected.filter((i) => parseCellRef(i.ref)?.sheet !== meta.sheet);
        p.onSelect([...elsewhere, ...itemsOf(meta.sheet, next.ranges)]);
    };
    const pointer = usePointer(apply);
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter') {
            if (p.selected.length) { e.preventDefault(); p.onAsk(); }
            return;
        }
        const next = p.selectable ? arrowKey({ ranges, ...cursor }, e.key, e.shiftKey, g) : null;
        if (!next) return;
        e.preventDefault();
        apply(() => next);
        const row = next.active?.row ?? 1;
        const el = scroller.current;
        const y = HEADER_H + (row - 1) * ROW_H;
        if (el && (y < el.scrollTop + HEADER_H + g.frozenRows * ROW_H || y + ROW_H > el.scrollTop + el.clientHeight)) el.scrollTo?.({ top: Math.max(0, y - el.clientHeight / 2) });
    };
    const look: RowLook = { g, merges: mergesOf(meta.merges), styles: meta.styles, ranges, flash, active: cursor.active };
    const frozen = Array.from({ length: g.frozenRows }, (_, i) => i + 1);
    const body = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    const ask = p.floatingAsk !== false && p.selected.length > 0 ? askPosition(g, ranges[ranges.length - 1]) : null;
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="sheet-grid">
            <div ref={scroller} role="grid" tabIndex={0} aria-multiselectable="true"
                aria-label={t('chat_file_viewer.grid_label', 'Sheet {sheet}. Arrow keys move, Shift extends, Enter asks for a change.', { sheet: meta.sheet })}
                className="relative min-h-0 flex-1 select-none overflow-auto bg-[#ffffff] text-[12px] text-[#111827] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1d4ed8] custom-scrollbar"
                onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
                onPointerDown={(e) => pointer.down(e, scroller.current)} onPointerMove={pointer.move} onKeyDown={onKeyDown}>
                <div className="relative" style={box(g.totalWidth, HEADER_H + g.top(g.rows + 1))}>
                    <HeaderRow look={look} />
                    {frozen.map((row) => <GridRow key={row} look={look} row={row} cells={p.cells.get(row)} stickyTop={HEADER_H + g.top(row)} />)}
                    <div aria-hidden="true" style={box(1, g.top(first) - g.top(g.frozenRows + 1))} />
                    {body.map((row) => <GridRow key={row} look={look} row={row} cells={p.cells.get(row)} stickyTop={null} />)}
                    {ask && (
                        <button type="button" className={ASK_BUTTON_CLASS} style={ask} data-testid="ask-for-change"
                            onPointerDown={(e) => e.stopPropagation()} onClick={p.onAsk}>
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            {t('chat_file_viewer.ask_change', 'Ask for a change')}
                        </button>
                    )}
                </div>
            </div>
            <SheetTabs sheets={meta.sheets} current={meta.sheet} onSheet={p.onSheet} flashed={flashedSheets(meta.sheet, p.flash)} />
        </div>
    );
}
