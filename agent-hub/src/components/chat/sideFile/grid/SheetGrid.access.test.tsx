import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import type { SelectedItem } from '../fileSelection';
import { GridHarness, gridCell as cell, type HarnessProps } from './SheetGrid.testkit';

/**
 * The grid as a person uses it (user test, round 2): the active cell shows the moment the grid has focus and its
 * address is announced, every arrow press moves, the corner takes the whole sheet, text runs on over empty cells with
 * the full text on hover, a number too wide never shows cut digits, and "ask" never lies over the data or the column letters.
 */
const DATA = Array.from({ length: 6 }, (_, i) => ({
    row: i + 2,
    cells: [{ column: 1, text: `0${i + 1}-07-2026` }, { column: 2, text: 'Groepenkast vervangen en getest' }, { column: 3, text: 'Klant' }, { column: 4, text: '2222,4917', style: 1 }],
}));
const WINDOW: GridWindow = {
    sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 7, columns: 5 }, frozen: { rows: 1, columns: 0 },
    columns: [{ column: 4, width: 50 }], defaultWidth: 80, merges: [], styles: [{}, { horizontal: 'right' }], from: 1, to: 100,
    rows: [{ row: 1, cells: [{ column: 1, text: 'Datum' }, { column: 2, text: 'Omschrijving' }, { column: 5, text: 'Een lange opmerking' }] }, ...DATA],
};

const Harness = (over: Omit<HarnessProps, 'window'>) => <GridHarness window={WINDOW} {...over} />;

describe('SheetGrid for keyboard and screen-reader users', () => {
    it('focus draws the active cell at once and announces it; the first arrow press moves; it comes back where it was', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<><Harness onItems={onItems} /><button type="button">After</button></>);
        await user.tab();
        expect(cell(1, 1).className).toContain('outline-[#1d4ed8]');
        expect(screen.getByTestId('grid-active-cell')).toHaveTextContent('A1 Datum');
        expect(onItems).not.toHaveBeenCalled();
        await user.keyboard('{ArrowDown}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(["'Q3'!A2"]);
        expect(screen.getByTestId('grid-active-cell')).toHaveTextContent('A2 01-07-2026');
        await user.keyboard('{Control>}{End}{/Control}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(["'Q3'!E7"]);
        await user.keyboard('{Home}');
        expect(onItems.mock.lastCall?.[0].map((i: SelectedItem) => i.ref)).toEqual(["'Q3'!A7"]);
        await user.tab();
        await user.tab({ shift: true });
        expect(cell(7, 1).className).toContain('outline-[#1d4ed8]');
    });

    it('the corner takes the whole sheet as one item', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<Harness onItems={onItems} />);
        await user.pointer({ keys: '[MouseLeft]', target: screen.getByRole('columnheader', { name: 'Select the whole sheet' }) });
        expect(onItems).toHaveBeenLastCalledWith([{ ref: "'Q3'", slide: 0, role: 'sheet' }]);
        expect(cell(4, 3)).toHaveAttribute('aria-selected', 'true');
    });

    it('text runs on over empty cells, the full text on hover; a number too wide is rounded, never cut', () => {
        render(<Harness />);
        const remark = cell(1, 5);
        expect(remark).toHaveAttribute('title', 'Een lange opmerking');
        expect(remark.querySelector('[data-spill]')).not.toBeNull();
        expect(cell(2, 2).querySelector('[data-spill]')).toBeNull();
        expect(cell(2, 2)).toHaveAttribute('title', 'Groepenkast vervangen en getest');
        const amount = cell(2, 4);
        expect(amount).toHaveTextContent('2222,5');
        expect(amount).toHaveAttribute('aria-label', '2222,4917');
        expect(amount).toHaveAttribute('title', '2222,4917');
    });

    it('"ask" for a block inside the data sits in the bar under the sheet, over no cell and no column letter', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.pointer({ keys: '[MouseLeft]', target: cell(3, 3) });
        const ask = screen.getByTestId('ask-for-change');
        expect(ask).toHaveAttribute('data-place', 'header');
        expect(ask.closest('[data-grid-header]')).toBeNull();
        expect(ask.closest('[role="grid"]')).toBeNull();
        expect(ask.closest('[data-testid="sheet-bar"]')).not.toBeNull();
    });
});
