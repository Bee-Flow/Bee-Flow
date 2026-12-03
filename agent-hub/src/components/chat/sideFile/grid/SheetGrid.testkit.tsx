// Test set-up shared by the tests of the panel's grid: the grid over one window of the wire shape, with its selection
// kept in state as the panel keeps it, and a cell by its row and column.
import { useState } from 'react';
import { vi } from 'vitest';
import type { GridCell, GridWindow } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import SheetGrid, { type SheetGridProps } from './SheetGrid';
import { cellsByRow } from './gridLayout';

export type HarnessProps = Partial<SheetGridProps> & { window: GridWindow; onItems?: (items: SelectedItem[]) => void };

export function GridHarness({ window, onItems, ...over }: HarnessProps) {
    const [selected, setSelected] = useState<SelectedItem[]>([]);
    const cells: Map<number, Map<number, GridCell>> = cellsByRow([window]);
    return (
        <SheetGrid meta={window} cells={cells} selected={selected} flash={[]} selectable onAsk={vi.fn()} onRows={() => {}} onSheet={vi.fn()} {...over}
            onSelect={(items) => { setSelected(items); onItems?.(items); }} />
    );
}

export const gridCell = (row: number, col: number) => document.querySelector(`[data-row="${row}"][data-col="${col}"]`) as HTMLElement;
