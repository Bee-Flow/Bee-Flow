import { describe, expect, it } from 'vitest';
import type { SheetData } from '@/api/sheetApi';
import { sheetGridOf } from './DocumentPreview';

/** A Bee Flow sheet on the right shows its numbers and dates in the reader's own notation; typed text stays as typed. */
const sheet = (cells: Record<string, string>, locale: 'nl' | 'en' = 'en'): SheetData => ({ columns: 4, rows: 4, cells, readOnly: true, locale });
const textOf = (grid: ReturnType<typeof sheetGridOf>, row: number, column: number) => grid.cells.get(row)?.get(column)?.text;

describe('a Bee Flow sheet in the file panel', () => {
    it('shows numbers and worked-out numbers with the reader\'s decimal comma, and an ISO date as the reader writes dates', () => {
        const grid = sheetGridOf(sheet({ A1: '1372.987', A2: '=A1*2', A3: '2026-07-01', A4: 'Omzet' }), 'nl');
        expect(textOf(grid, 1, 1)).toBe('1372,987');
        expect(textOf(grid, 2, 1)).toBe('2745,974');
        expect(textOf(grid, 3, 1)).toBe('01-07-2026');
        expect(textOf(grid, 4, 1)).toBe('Omzet');
    });

    it('keeps an amount the way it was typed', () => {
        const grid = sheetGridOf(sheet({ A1: '€ 1.134,70', A2: '1,5' }, 'nl'), 'nl');
        expect(textOf(grid, 1, 1)).toBe('€ 1.134,70');
        expect(textOf(grid, 2, 1)).toBe('1,5');
    });

    it('an English reader sees a decimal point and their own date order', () => {
        const grid = sheetGridOf(sheet({ A1: '1372.987', A2: '2026-07-01' }), 'en-GB');
        expect(textOf(grid, 1, 1)).toBe('1372.987');
        expect(textOf(grid, 2, 1)).toBe('01/07/2026');
    });
});
