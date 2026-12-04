// The number formats of a spreadsheet document (server/shared/expr/sheetFormat.mjs, mirrored to
// src/shared/expr/sheetFormat.mjs by `npm run gen:shared`) behind explicit types, like sheetEngine.ts
// does for the formula engine.

import * as shared from '@shared/expr/sheetFormat.mjs';

type SheetFormatType = 'decimal' | 'integer' | 'percent' | 'currency' | 'date';
export interface SheetFormat {
    type: SheetFormatType;
    decimals?: number;
    currency?: string;
    grouping?: false;
    negativeRed?: true;
}
export interface SheetFormatEntry { range: string; format: SheetFormat | null }

interface FormatApi {
    cleanTabFormats: (raw: unknown) => SheetFormatEntry[];
    formatLookup: (entries: SheetFormatEntry[]) => (name: string) => SheetFormat | null;
    formatCellValue: (value: unknown, format: SheetFormat | null | undefined, locale: 'nl' | 'en') => { text: string; negative: boolean } | null;
    withRangeFormat: (entries: SheetFormatEntry[], rangeText: string, format: SheetFormat | null) => SheetFormatEntry[] | null;
}
const api: FormatApi = shared;

/** A tab's stored formats, checked; anything that is not one is left out. */
export const cleanTabFormats = (raw: unknown): SheetFormatEntry[] => api.cleanTabFormats(raw);
/** The format of a cell by name ("C12"); a later range wins. */
export const formatLookup = (entries: SheetFormatEntry[]): ((name: string) => SheetFormat | null) => api.formatLookup(entries);
/** A computed value as its format shows it, or null when the format does not apply (text, no format). */
export const formatCellValue = (value: unknown, format: SheetFormat | null | undefined, locale: 'nl' | 'en') => api.formatCellValue(value, format, locale);
/** The list with `format` set on a range ("C2:D40"; null clears it): what it covers entirely goes, the new entry comes last. Null for a range that is not one. */
export const withRangeFormat = (entries: SheetFormatEntry[], rangeText: string, format: SheetFormat | null): SheetFormatEntry[] | null => api.withRangeFormat(entries, rangeText, format);
