import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GridWindow } from '@/api/queries/filePreviews';
import SheetGrid from './SheetGrid';
import { cellsByRow, ROW_H } from './gridLayout';

/**
 * The grid draws what is in the workbook: a formula the server could not compute shows its formula in grey with
 * "Calculated when the file is opened in Excel" (never a blank), borders, a data bar, a red conditional fill, the
 * workbook's font, and a tall title row; a cell's full text is its title.
 */
const WINDOW: GridWindow = {
    sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 3, columns: 3 }, frozen: null,
    columns: [], merges: [], defaultHeight: 20, heights: { 1: 40 },
    styles: [
        { bold: true, font: 'Georgia', size: 14, border: { bottom: 'medium #000000' } },
        { horizontal: 'right', fill: '#FFC7CE', color: '#9C0006' },
        { bar: '#638EC6', horizontal: 'right' },
    ],
    from: 1, to: 100,
    rows: [
        { row: 1, cells: [{ column: 1, text: 'Totaal', style: 0 }] },
        { row: 2, cells: [{ column: 1, text: '€ 2.222,49', style: 1 }, { column: 2, text: '=XIRR(B1:B3,C1:C3)', pending: true }, { column: 3, text: '12', style: 2, bar: 0.5 }] },
    ],
};

const cell = (row: number, col: number) => document.querySelector(`[data-row="${row}"][data-col="${col}"]`) as HTMLElement;

describe('SheetGrid looks', () => {
    it('shows a formula that is not computed yet in grey with its reason, and draws borders, fills, bars, fonts and row heights', () => {
        render(<SheetGrid meta={WINDOW} cells={cellsByRow([WINDOW])} selected={[]} flash={[]} selectable onSelect={vi.fn()} onAsk={vi.fn()} onRows={() => {}} onSheet={vi.fn()} />);
        const pending = cell(2, 2);
        expect(pending).toHaveTextContent('=XIRR(B1:B3,C1:C3)');
        expect(pending).toHaveAttribute('title', 'Calculated when the file is opened in Excel');
        expect(pending.className).toContain('text-[#6b7280]');
        const title = cell(1, 1);
        expect(title.style.fontFamily).toContain('Georgia');
        expect(title.style.borderBottom).toBe('2px solid rgb(0, 0, 0)');
        expect(title.style.height).toBe(`${2 * ROW_H}px`);
        expect(cell(2, 1).style.backgroundColor).toBe('rgb(255, 199, 206)');
        expect(cell(2, 3).style.backgroundImage).toContain('linear-gradient');
        expect(cell(2, 1).title).toBe('€ 2.222,49');
    });
});
