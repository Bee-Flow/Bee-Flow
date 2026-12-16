// The grid of a workbook in the file panel, connected: it asks the server for the windows of rows
// the screen needs (GET /api/file-previews?part=grid, a hundred rows each; the first window always,
// it holds the frozen rows) and hands the cells to SheetGrid.
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { GRID_WINDOW_ROWS, storedFileGrid, useGridWindows, type GridSource, type GridWindow } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import SheetGrid from './SheetGrid';
import { cellsByRow, heightsByRow } from './gridLayout';

interface SheetPanelProps {
    fileKey: string;
    /** Where the windows come from when it is not a stored file of the chat (a file of a connected folder). */
    source?: GridSource;
    /** The sheet on screen ('' : the first). */
    sheet: string;
    onSheet: (name: string) => void;
    selected: readonly SelectedItem[];
    flash: readonly string[];
    selectable: boolean;
    onSelect: (items: SelectedItem[]) => void;
    onAsk: () => void;
    floatingAsk: boolean;
    loadingView: ReactNode;
    unavailableView: ReactNode;
    /** What shows when the first window failed; a function gets the error, when it happened and a retry. */
    failedView: ReactNode | ((failure: GridFailure) => ReactNode);
}

/** A failed first window: why, when (ms) and how to ask again. */
export interface GridFailure { error: Error; at: number; retry: () => void }

/** The windows (numbered from 0) that hold rows `first`..`last`, and the first one. */
export function windowsFor(first: number, last: number): number[] {
    const from = Math.floor((Math.max(1, first) - 1) / GRID_WINDOW_ROWS);
    const to = Math.floor((Math.max(first, last) - 1) / GRID_WINDOW_ROWS);
    const out = new Set([0]);
    for (let w = from; w <= to; w += 1) out.add(w);
    return [...out];
}

/** The query list changes on every render. Cache the layout inputs while the loaded windows stay the same. */
function useSheetData(next: (GridWindow | undefined)[]) {
    const [grids, setGrids] = useState(next);
    if (grids.length !== next.length || next.some((grid, i) => grid !== grids[i])) setGrids(next);
    return useMemo(() => ({
        cells: cellsByRow(grids),
        meta: grids[0] ? { ...grids[0], heights: heightsByRow(grids) } : null,
    }), [grids]);
}

export default function SheetPanel(p: SheetPanelProps) {
    const [windows, setWindows] = useState<number[]>([0]);
    const onRows = useCallback((first: number, last: number) => {
        const want = windowsFor(first, last);
        setWindows((prev) => (prev.join(',') === want.join(',') ? prev : want));
    }, []);
    const queries = useGridWindows(p.source ?? storedFileGrid(p.fileKey), p.sheet, windows);
    const grids = queries.map((q) => (q.data?.kind === 'ready' ? q.data.grid : undefined));
    const { cells, meta } = useSheetData(grids);
    const head = queries[0];
    if (head?.isError) {
        return <>{typeof p.failedView === 'function' ? p.failedView({ error: head.error, at: head.errorUpdatedAt, retry: () => void head.refetch() }) : p.failedView}</>;
    }
    if (head?.data?.kind === 'unavailable') return <>{p.unavailableView}</>;
    if (!meta) return <>{p.loadingView}</>;
    return (
        <SheetGrid meta={meta} cells={cells} selected={p.selected} flash={p.flash} selectable={p.selectable}
            onSelect={p.onSelect} onAsk={p.onAsk} onRows={onRows} onSheet={p.onSheet} floatingAsk={p.floatingAsk} />
    );
}
