// What one grid cell shows, from its typed text, its computed result and its number format.

import { formatCellValue, type SheetFormat } from '@/utils/sheetFormat';
import type { CellResult } from './sheetEngine';

/** The text a cell shows without its format: its result, or its raw text when nothing was computed. */
function plainText(raw: string | undefined, res: CellResult | undefined): string {
    if (raw === undefined) return '';
    return res ? res.display : raw;
}

/**
 * What a cell shows: its result through its number format (the value itself stays raw in the
 * formula bar and while editing), or its raw text when nothing was computed.
 */
export function viewOf(raw: string | undefined, res: CellResult | undefined, format: SheetFormat | null = null, locale: 'nl' | 'en' = 'en') {
    const shown = raw !== undefined && res && !res.error ? formatCellValue(res.value, format, locale) : null;
    const error = res?.error ? (res.display || res.error) : null;
    if (!shown) return { display: plainText(raw, res), numeric: typeof res?.value === 'number', negative: false, error };
    return { display: shown.text, numeric: true, negative: shown.negative && format?.negativeRed === true, error };
}
