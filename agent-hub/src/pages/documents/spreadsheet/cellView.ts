// What one grid cell shows, from its typed text, its computed result and its number format.

import { formatCellValue, type SheetFormat } from '@/utils/sheetFormat';
import { formatValue, type CellResult } from './sheetEngine';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * What a cell without a number format shows the reader (`locale` an Intl tag): a number (typed plainly or worked
 * out) with their own decimal sign, a date written as 2026-07-01 in their own order; text, and an amount kept as it
 * was typed ("€ 1.134,70"), as it is. The Documents preview and the sheet editor show cells the same way.
 */
export function readerText(result: CellResult, locale: string): string {
    const { value, display } = result;
    if (result.error) return display;
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15 && display === formatValue(value)) {
        return new Intl.NumberFormat(locale, { maximumFractionDigits: 10, useGrouping: false }).format(value);
    }
    const date = typeof value === 'string' ? ISO_DATE.exec(value) : null;
    if (date && display === value) {
        const at = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
        if (!Number.isNaN(at)) return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(at);
    }
    return display;
}

/**
 * The text a cell shows without its format: its result (in the reader's notation when their locale is given), or
 * its raw text when nothing was computed.
 */
function plainText(raw: string | undefined, res: CellResult | undefined, readerLocale?: string): string {
    if (raw === undefined) return '';
    if (!res) return raw;
    return readerLocale ? readerText(res, readerLocale) : res.display;
}

/**
 * What a cell shows: its result through its number format (the value itself stays raw in the
 * formula bar and while editing), or without one in the reader's notation (`readerLocale`, an Intl
 * tag), or its raw text when nothing was computed.
 */
export function viewOf(raw: string | undefined, res: CellResult | undefined, format: SheetFormat | null = null, locale: 'nl' | 'en' = 'en', readerLocale?: string) {
    const shown = raw !== undefined && res && !res.error ? formatCellValue(res.value, format, locale) : null;
    const error = res?.error ? (res.display || res.error) : null;
    if (!shown) return { display: plainText(raw, res, readerLocale), numeric: typeof res?.value === 'number', negative: false, error };
    return { display: shown.text, numeric: true, negative: shown.negative && format?.negativeRed === true, error };
}
