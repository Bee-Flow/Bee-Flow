import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { GridCell, GridWindow } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import SheetGrid, { type SheetGridProps } from './SheetGrid';
import { cellsByRow, geometryOf, HEADER_H } from './gridLayout';
import { flashedSheets, keyScrollTop, scrollToBlock } from './gridFlash';

/**
 * The keyboard in the panel's grid and what a change shows (user test): Tab leaves the grid in one step (the sheet tabs
 * are one stop), Enter on a selection asks for a change and keeps it, the grid scrolls to the first changed block, and
 * a sheet changed as a whole outlines its tab.
 */
const WINDOW: GridWindow = {
    sheets: [{ name: 'Data' }, { name: 'Notes' }, { name: 'Q1 2026' }],
    sheet: 'Data', size: { rows: 300, columns: 4 }, frozen: { rows: 1, columns: 0 },
    columns: [], merges: [], styles: [{}], from: 1, to: 100,
    rows: [{ row: 1, cells: [{ column: 1, text: 'Head' }] }, { row: 2, cells: [{ column: 1, text: 'Pens' }] }],
};

function Harness(over: Partial<SheetGridProps> & { onItems?: (items: SelectedItem[]) => void }) {
    const [selected, setSelected] = useState<SelectedItem[]>([]);
    const cells: Map<number, Map<number, GridCell>> = cellsByRow([WINDOW]);
    return (
        <>
            <SheetGrid meta={WINDOW} cells={cells} selected={selected} flash={[]} selectable onAsk={vi.fn()} onRows={() => {}} onSheet={vi.fn()} {...over}
                onSelect={(items) => { setSelected(items); over.onItems?.(items); }} />
            <button type="button">After the grid</button>
        </>
    );
}

describe('gridFlash', () => {
    const g = geometryOf(WINDOW);
    it('scrolls a changed block below the screen into view, with a row above it; one in view stays put', () => {
        expect(scrollToBlock(g, { top: 120, bottom: 125, left: 1, right: 2 }, { top: 0, left: 0, height: 300, width: 400 })).toEqual({ top: (120 - 1 - 1) * 22 - 22, left: 0 });
        expect(scrollToBlock(g, { top: 3, bottom: 3, left: 1, right: 1 }, { top: 0, left: 0, height: 300, width: 400 })).toBeNull();
    });

    it('rows of their own height: a block and a key move scroll by the rows as drawn, not by 22 px rows', () => {
        // Rows 2..41 are 66 px tall (three times the row): row 10 starts at 8 × 66 below the frozen row.
        const heights = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i + 2, 60]));
        const tall = geometryOf({ ...WINDOW, defaultHeight: 20, heights });
        expect(tall.height(10)).toBe(66);
        expect(scrollToBlock(tall, { top: 10, bottom: 10, left: 1, right: 1 }, { top: 0, left: 0, height: 300, width: 400 })).toEqual({ top: 7 * 66, left: 0 });
        expect(scrollToBlock(tall, { top: 4, bottom: 4, left: 1, right: 1 }, { top: 0, left: 0, height: 300, width: 400 })).toBeNull();
        // A key move to row 5: in 22 px rows it would be in view; drawn 66 px tall it is below a 300 px view.
        expect(keyScrollTop(tall, 5, { top: 0, height: 300 })).toBe(HEADER_H + tall.top(5) - 150);
        expect(keyScrollTop(tall, 3, { top: 0, height: 300 })).toBeNull();
        expect(keyScrollTop(tall, 1, { top: 2000, height: 300 })).toBeNull();
    });

    it('outlines the tab of a sheet changed as a whole, and of a change on another sheet', () => {
        expect([...flashedSheets('Data', ['Data!A2', "'Q1 2026'", 'Notes!B2:B9'])].sort()).toEqual(['Notes', 'Q1 2026']);
        expect([...flashedSheets('Data', ['Data'])]).toEqual(['Data']);
    });
});

describe('SheetGrid keyboard and changes', () => {
    it('Tab leaves the grid in one step; the sheet tabs are one stop with the arrow keys between them', async () => {
        const user = userEvent.setup();
        const onSheet = vi.fn();
        render(<Harness onSheet={onSheet} />);
        await user.tab();
        expect(screen.getByRole('grid')).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('tab', { name: 'Data' })).toHaveFocus();
        await user.keyboard('{ArrowRight}');
        expect(onSheet).toHaveBeenCalledWith('Notes');
        await user.tab();
        expect(screen.getByRole('button', { name: 'After the grid' })).toHaveFocus();
    });

    it('Enter on a selection asks for a change and the selection stays', async () => {
        const user = userEvent.setup();
        const onAsk = vi.fn();
        const onItems = vi.fn();
        render(<Harness onAsk={onAsk} onItems={onItems} />);
        await user.tab();
        await user.keyboard('{ArrowDown}{Shift>}{ArrowDown}{/Shift}{Enter}');
        expect(onAsk).toHaveBeenCalledTimes(1);
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Data!A2:A3']);
        expect(document.querySelector('[data-row="2"][data-col="1"]')).toHaveAttribute('aria-selected', 'true');
    });

    it('Enter with nothing selected asks about the whole file (the chat\'s box takes it), instead of doing nothing', async () => {
        const user = userEvent.setup();
        const onAsk = vi.fn();
        render(<Harness onAsk={onAsk} />);
        await user.tab();
        await user.keyboard('{Enter}');
        expect(onAsk).toHaveBeenCalledTimes(1);
    });

    it('after a change scrolls to the first changed block and outlines the tab of a whole-sheet change', () => {
        const proto = HTMLElement.prototype as unknown as { scrollTo?: unknown };
        const before = proto.scrollTo;
        const scrollTo = vi.fn();
        proto.scrollTo = scrollTo;
        const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
        const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
        try {
            render(<Harness flash={['Data!B150:B152', 'Notes']} />);
            expect(scrollTo).toHaveBeenCalledWith({ top: (150 - 1 - 1) * 22 - 22, left: 0 });
            const tabs = screen.getByRole('tablist');
            expect(within(tabs).getByRole('tab', { name: 'Notes' })).toHaveAttribute('data-flash', 'true');
            expect(within(tabs).getByRole('tab', { name: 'Data' })).not.toHaveAttribute('data-flash');
        } finally {
            height.mockRestore();
            width.mockRestore();
            proto.scrollTo = before;
        }
    });
});
