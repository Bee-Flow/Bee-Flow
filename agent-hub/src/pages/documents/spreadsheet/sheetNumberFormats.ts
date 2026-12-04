// The number formats the sheet's tool row offers, and the range of the
// selection they are set on. The formats are the stored ones of
// shared/expr/sheetFormat.mjs; the choice that fits the active cell's format is
// the one shown as chosen.

import type { SheetFormat } from '@/utils/sheetFormat';
import { cellName } from './sheetEngine';
import { COLUMNS, MAX_ROWS, type Range, type SelectionKind } from './sheetModel';

export type NumberFormatChoice = 'none' | 'number' | 'thousands' | 'percent' | 'currency' | 'date';

export const NUMBER_FORMAT_CHOICES: ReadonlyArray<{ id: NumberFormatChoice; format: SheetFormat | null }> = [
    { id: 'none', format: null },
    { id: 'number', format: { type: 'decimal', decimals: 2, grouping: false } },
    { id: 'thousands', format: { type: 'integer' } },
    { id: 'percent', format: { type: 'percent' } },
    { id: 'currency', format: { type: 'currency', currency: 'EUR' } },
    { id: 'date', format: { type: 'date' } },
];

/** The choice a stored format reads as (a number with a separator and decimals counts as "number"). */
export function choiceOf(format: SheetFormat | null | undefined): NumberFormatChoice {
    if (!format) return 'none';
    if (format.type === 'decimal') return 'number';
    if (format.type === 'integer') return 'thousands';
    return format.type;
}

/** The selection as a format range: whole columns run to the last row a sheet has, whole rows over every column. */
export function formatRangeOf(r: Range, kind: SelectionKind): string {
    const lastCol = Math.min(r.c2, COLUMNS - 1);
    const lastRow = kind === 'columns' ? MAX_ROWS - 1 : Math.min(r.r2, MAX_ROWS - 1);
    const from = cellName(kind === 'rows' ? 0 : r.c1, kind === 'columns' ? 0 : r.r1);
    const to = cellName(kind === 'rows' ? COLUMNS - 1 : lastCol, lastRow);
    return from === to ? from : `${from}:${to}`;
}
