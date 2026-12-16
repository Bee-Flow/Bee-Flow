import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import { GridHarness, gridCell } from './SheetGrid.testkit';
import { HEADER_H, ROW_H, ROWNUM_W } from './gridLayout';

const sheet: GridWindow = {
    sheet: 'Sheet1', sheets: [{ name: 'Sheet1' }], size: { rows: 0, columns: 0 },
    columns: [], defaultWidth: 64, styles: [], frozen: null, merges: [], from: 1, to: 0, rows: [],
};

describe('Empty workbook selection', () => {
    it('sends F17:J32 as a single reference and selects exactly its eighty cells', async () => {
        const onItems = vi.fn();
        const user = userEvent.setup();
        render(<GridHarness window={sheet} onItems={onItems} />);
        const grid = screen.getByRole('grid');
        expect(grid).toHaveAttribute('aria-rowcount', '101');
        expect(grid).toHaveAttribute('aria-colcount', '53');
        await user.pointer([
            { keys: '[MouseLeft>]', target: gridCell(17, 6) },
            { target: gridCell(32, 10) }, { keys: '[/MouseLeft]' },
        ]);
        expect(onItems).toHaveBeenLastCalledWith([{ ref: 'Sheet1!F17:J32', role: 'cells', slide: 0 }]);
        for (const row of [17, 32]) for (const col of [6, 10]) expect(gridCell(row, col)).toHaveAttribute('aria-selected', 'true');
        expect(grid.querySelectorAll('[role=gridcell][aria-selected=true]')).toHaveLength(80);
        expect(grid.querySelectorAll('[role=gridcell]').length).toBeLessThan(1100);
    });

    it('scrolls to each corner without keeping the first cells mounted', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<GridHarness window={sheet} onItems={onItems} />);
        const grid = screen.getByRole('grid');
        Object.defineProperties(grid, { clientWidth: { value: 440 }, clientHeight: { value: 300 } });
        for (const [row, col, ref] of [[1, 1, 'A1'], [1, 52, 'AZ1'], [100, 1, 'A100'], [100, 52, 'AZ100']] as const) {
            grid.scrollLeft = col === 1 ? 0 : ROWNUM_W + 52 * 64 - 440;
            grid.scrollTop = row === 1 ? 0 : HEADER_H + 100 * ROW_H - 300;
            fireEvent.scroll(grid);
            await user.click(gridCell(row, col));
            expect(onItems).toHaveBeenLastCalledWith([{ ref: 'Sheet1!' + ref, role: 'cells', slide: 0 }]);
            expect(grid.querySelectorAll('[role=gridcell]').length).toBeLessThan(450);
        }
        expect(gridCell(1, 1)).toBeNull();
    });

    it('does not continue a cancelled drag or allow a selection in read-only mode', async () => {
        const onItems = vi.fn();
        const { rerender } = render(<GridHarness window={sheet} onItems={onItems} />);
        fireEvent.pointerDown(gridCell(17, 6), { button: 0, buttons: 1, pointerId: 7 });
        expect(onItems).toHaveBeenCalledOnce();
        fireEvent.pointerCancel(window, { pointerId: 7 });
        fireEvent.pointerMove(gridCell(32, 10), { buttons: 1, pointerId: 7 });
        expect(onItems).toHaveBeenCalledOnce();
        rerender(<GridHarness window={sheet} onItems={onItems} selectable={false} />);
        await userEvent.setup().click(gridCell(17, 10));
        expect(onItems).toHaveBeenCalledOnce();
    });
});
