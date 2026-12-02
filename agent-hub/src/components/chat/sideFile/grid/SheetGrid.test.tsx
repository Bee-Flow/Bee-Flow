import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { GridCell, GridWindow } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import SheetGrid, { type SheetGridProps } from './SheetGrid';
import { cellsByRow } from './gridLayout';
import { windowsFor } from './SheetPanel';

/**
 * The grid of a workbook in the file panel, from a window of the documented wire shape: column letters, row numbers,
 * the cells' text and formatting, merges and frozen rows; click, drag, headers, Shift and Ctrl select; the keyboard
 * moves and Enter asks; the tabs switch sheets; changed ranges are outlined.
 */
const WINDOW: GridWindow = {
    sheets: [{ name: 'Data' }, { name: 'Notes' }, { name: 'Hidden', hidden: true }],
    sheet: 'Data', size: { rows: 4, columns: 3 }, frozen: { rows: 1, columns: 0 },
    columns: [{ column: 1, width: 120 }], merges: ['A1:C1'],
    styles: [{}, { bold: true, fill: '#ffeeaa', horizontal: 'center' }],
    from: 1, to: 100,
    rows: [
        { row: 1, cells: [{ column: 1, text: 'Prices', style: 1 }] },
        { row: 2, cells: [{ column: 1, text: 'Pens' }, { column: 3, text: '€ 1,50' }] },
        { row: 3, cells: [{ column: 1, text: 'Ink' }] },
    ],
};

const cell = (row: number, col: number) => document.querySelector(`[data-row="${row}"][data-col="${col}"]`) as HTMLElement;

function Harness(over: Partial<SheetGridProps> & { onItems?: (items: SelectedItem[]) => void }) {
    const [selected, setSelected] = useState<SelectedItem[]>([]);
    const cells: Map<number, Map<number, GridCell>> = cellsByRow([WINDOW]);
    return (
        <SheetGrid meta={WINDOW} cells={cells} selected={selected} flash={[]} selectable onAsk={vi.fn()} onRows={() => {}} onSheet={vi.fn()} {...over}
            onSelect={(items) => { setSelected(items); over.onItems?.(items); }} />
    );
}

describe('SheetGrid', () => {
    it('draws letters, numbers, text with its formatting, a merge over its cells, and the visible tabs', () => {
        render(<Harness />);
        expect(screen.getByRole('columnheader', { name: 'Column B' })).toHaveTextContent('B');
        expect(screen.getByRole('rowheader', { name: 'Row 3' })).toHaveTextContent('3');
        const title = cell(1, 1);
        expect(title).toHaveTextContent('Prices');
        expect(title.style.fontWeight).toBe('600');
        expect(title.style.backgroundColor).toBe('rgb(255, 238, 170)');
        expect(title.style.width).toBe('280px');
        expect(cell(1, 2)).toBeNull();
        expect(cell(2, 3)).toHaveTextContent('€ 1,50');
        const tabs = screen.getByRole('tablist', { name: 'Sheets' });
        expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Data', 'Notes']);
        expect(within(tabs).getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
    });

    it('a click, a drag, Shift and Ctrl select cells; the items are refs of the sheet', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<Harness onItems={onItems} />);
        await user.pointer({ keys: '[MouseLeft]', target: cell(2, 1) });
        expect(onItems).toHaveBeenLastCalledWith([{ ref: 'Data!A2', slide: 0, role: 'cells' }]);
        await user.pointer([{ keys: '[MouseLeft>]', target: cell(2, 1) }, { target: cell(3, 3) }, { keys: '[/MouseLeft]' }]);
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Data!A2:C3']);
        await user.keyboard('{Shift>}');
        await user.pointer({ keys: '[MouseLeft]', target: cell(4, 2) });
        await user.keyboard('{/Shift}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Data!A2:B4']);
        await user.keyboard('{Control>}');
        await user.pointer({ keys: '[MouseLeft]', target: cell(1, 1) });
        await user.keyboard('{/Control}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Data!A2:B4', 'Data!A1']);
        expect(cell(3, 1)).toHaveAttribute('aria-selected', 'true');
    });

    it('a column or row header picks the whole column or row; blocks on another sheet are kept', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<Harness onItems={onItems} selected={[{ ref: 'Notes!A1', slide: 0, role: 'cells' }]} />);
        await user.pointer({ keys: '[MouseLeft]', target: screen.getByRole('columnheader', { name: 'Column C' }) });
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Notes!A1', 'Data!C:C']);
        await user.pointer({ keys: '[MouseLeft]', target: screen.getByRole('rowheader', { name: 'Row 2' }) });
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Notes!A1', 'Data!2:2']);
    });

    it('the keyboard: Tab to the grid, arrows move, Shift extends, Enter asks; a tab switches the sheet', async () => {
        const user = userEvent.setup();
        const onAsk = vi.fn();
        const onSheet = vi.fn();
        const onItems = vi.fn();
        render(<Harness onAsk={onAsk} onSheet={onSheet} onItems={onItems} />);
        await user.tab();
        expect(screen.getByRole('grid', { name: /Sheet Data/ })).toHaveFocus();
        await user.keyboard('{ArrowDown}{ArrowRight}{Shift>}{ArrowDown}{/Shift}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(['Data!B1:B2']);
        await user.keyboard('{Enter}');
        expect(onAsk).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('ask-for-change')).toBeInTheDocument();
        await user.click(screen.getByRole('tab', { name: 'Notes' }));
        expect(onSheet).toHaveBeenCalledWith('Notes');
    });

    it('outlines the ranges a change touched on this sheet', () => {
        render(<Harness flash={['Data!A2:A3', 'Notes!A1']} />);
        expect(cell(2, 1).className).toContain('outline-[#15803d]');
        expect(cell(3, 1).className).toContain('motion-safe:animate-pulse');
        expect(cell(2, 3).className).not.toContain('outline-[#15803d]');
    });

    it('loads the windows the rows on screen need, and always the first', () => {
        expect(windowsFor(2, 60)).toEqual([0]);
        expect(windowsFor(180, 260)).toEqual([0, 1, 2]);
    });
});
