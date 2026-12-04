// @typecheck strict
/**
 * Number formats of a spreadsheet document: how a cell's NUMBER is shown
 * (16,55% instead of 0.1655172414, € 1.234,50, a red -12), never what it
 * holds. The typed value stays what it was; the formula bar and editing show
 * it raw. Shared with the browser like the rest of shared/expr (the
 * agent-hub copy is GENERATED, `npm run gen:shared`).
 *
 * Stored with the document, per tab, as a list of ranges (a later entry wins
 * where two overlap; jsonb keeps array order, not key order):
 *
 *   settings.sheet.formats = { [tabId]: [{ range: "C2:C40", format: { type: "percent", decimals: 2 } }, …] }
 *
 * A sheet without `formats` (every sheet from before this existed) shows its
 * numbers as it always did. A format is one of the types the chat's
 * create_spreadsheet writes (office/xlsxStyles.mts), plus two switches:
 *
 *   { type: 'decimal'|'integer'|'percent'|'currency'|'date', decimals?: 0-6,
 *     currency?: 'EUR', grouping?: false, negativeRed?: true }
 *
 * Anything else in the stored data is ignored (read with cleanTabFormats), so
 * a hand-edited or damaged list shows plain numbers instead of breaking the grid.
 *
 * @module sheetFormat
 */

import { EXCEL_EPOCH, isoDateSerial } from './sheetDates.mjs';

/** @typedef {'decimal'|'integer'|'percent'|'currency'|'date'} SheetFormatType */
/** @typedef {{ type: SheetFormatType, decimals?: number, currency?: string, grouping?: false, negativeRed?: true }} SheetFormat */
/** @typedef {{ range: string, format: SheetFormat | null }} SheetFormatEntry */
/** @typedef {{ c0: number, r0: number, c1: number, r1: number }} SheetRange 0-based, inclusive */

export const SHEET_FORMAT_TYPES = Object.freeze(/** @type {SheetFormatType[]} */ (['decimal', 'integer', 'percent', 'currency', 'date']));
/** Ranges per tab; an import or a tool that would go past it keeps the first ones. */
export const MAX_FORMAT_RANGES = 1000;
const MAX_DECIMALS = 6;
const MAX_ROWS = 2000;
const DEFAULT_DECIMALS = Object.freeze({ decimal: 2, integer: 0, percent: 0, currency: 2, date: 0 });

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * A three-letter currency code, upper case; null when it is not one.
 * @param {unknown} raw
 */
function currencyOf(raw) {
    if (typeof raw !== 'string') return null;
    const s = raw.trim().toUpperCase();
    if (s.length !== 3) return null;
    for (const ch of s) if (ch < 'A' || ch > 'Z') return null;
    return s;
}

/**
 * A stored or requested format, checked: the canonical object, or null when it is not one.
 * @param {unknown} raw
 * @returns {SheetFormat | null}
 */
export function cleanSheetFormat(raw) {
    if (!isObject(raw)) return null;
    const type = /** @type {SheetFormatType} */ (raw.type);
    if (!SHEET_FORMAT_TYPES.includes(type)) return null;
    /** @type {SheetFormat} */
    const out = { type };
    if (type === 'currency') out.currency = currencyOf(raw.currency) || 'EUR';
    if (type !== 'date' && type !== 'integer' && Number.isInteger(raw.decimals)) {
        out.decimals = Math.min(MAX_DECIMALS, Math.max(0, /** @type {number} */ (raw.decimals)));
    }
    if (type !== 'date' && raw.grouping === false) out.grouping = false;
    if (type !== 'date' && raw.negativeRed === true) out.negativeRed = true;
    return out;
}

/**
 * "C2", "C2:D40" (A-Z, rows 1-2000) as a 0-based range; null when it is not one.
 * @param {unknown} text
 * @returns {SheetRange | null}
 */
export function parseFormatRange(text) {
    if (typeof text !== 'string') return null;
    const parts = text.trim().toUpperCase().split(':');
    if (parts.length > 2) return null;
    const cells = parts.map(cellOf);
    const [a, b = a] = cells;
    if (!a || !b) return null;
    return { c0: Math.min(a.c, b.c), r0: Math.min(a.r, b.r), c1: Math.max(a.c, b.c), r1: Math.max(a.r, b.r) };
}

/**
 * @param {string} s  "C12"
 * @returns {{ c: number, r: number } | null}
 */
function cellOf(s) {
    if (s.length < 2 || s[0] < 'A' || s[0] > 'Z') return null;
    const digits = s.slice(1);
    if (digits[0] === '0') return null;
    for (const ch of digits) if (ch < '0' || ch > '9') return null;
    const row = Number(digits);
    if (row < 1 || row > MAX_ROWS) return null;
    return { c: s.charCodeAt(0) - 65, r: row - 1 };
}

/**
 * A 0-based range as text: "C2" or "C2:D40".
 * @param {SheetRange} r
 */
export function formatRangeText(r) {
    const a = `${String.fromCharCode(65 + r.c0)}${r.r0 + 1}`;
    const b = `${String.fromCharCode(65 + r.c1)}${r.r1 + 1}`;
    return a === b ? a : `${a}:${b}`;
}

/**
 * One tab's stored list, checked: entries with a bad range are dropped, a bad
 * format reads as "no format" (null), and only the first MAX_FORMAT_RANGES stay.
 * @param {unknown} raw
 * @returns {SheetFormatEntry[]}
 */
export function cleanTabFormats(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {SheetFormatEntry[]} */
    const out = [];
    for (const item of raw) {
        if (out.length >= MAX_FORMAT_RANGES) break;
        if (!isObject(item)) continue;
        const range = parseFormatRange(item.range);
        if (!range) continue;
        out.push({ range: formatRangeText(range), format: cleanSheetFormat(item.format) });
    }
    return out;
}

/**
 * The format list with `format` set on `rangeText` (null clears it): every
 * entry the new range covers entirely goes, the new one is added at the end.
 * @param {SheetFormatEntry[]} entries  already cleaned
 * @param {string} rangeText
 * @param {SheetFormat | null} format
 * @returns {SheetFormatEntry[] | null}  null when the range is not one
 */
export function withRangeFormat(entries, rangeText, format) {
    const range = parseFormatRange(rangeText);
    if (!range) return null;
    const kept = entries.filter((e) => {
        const r = parseFormatRange(e.range);
        return r && !(r.c0 >= range.c0 && r.c1 <= range.c1 && r.r0 >= range.r0 && r.r1 <= range.r1);
    });
    // Clearing a range nothing else overlaps needs no entry of its own.
    const overlapped = kept.some((e) => {
        const r = /** @type {SheetRange} */ (parseFormatRange(e.range));
        return r.c0 <= range.c1 && r.c1 >= range.c0 && r.r0 <= range.r1 && r.r1 >= range.r0;
    });
    if (format === null && !overlapped) return kept;
    return [...kept, { range: formatRangeText(range), format }];
}

/**
 * A lookup of the format per cell name ("C12"), over a cleaned list.
 * @param {SheetFormatEntry[]} entries
 * @returns {(name: string) => SheetFormat | null}
 */
export function formatLookup(entries) {
    const parsed = entries.map((e) => ({ r: /** @type {SheetRange} */ (parseFormatRange(e.range)), f: e.format }));
    return (name) => {
        if (!parsed.length) return null;
        const at = cellOf(String(name).toUpperCase());
        if (!at) return null;
        for (let i = parsed.length - 1; i >= 0; i -= 1) {
            const { r, f } = parsed[i];
            if (at.c >= r.c0 && at.c <= r.c1 && at.r >= r.r0 && at.r <= r.r1) return f;
        }
        return null;
    };
}

// ── Display ─────────────────────────────────────────────────────────

const INTL_LOCALES = Object.freeze({ nl: 'nl-NL', en: 'en-GB' });
/** @type {Map<string, Intl.NumberFormat | Intl.DateTimeFormat | null>} */
const cache = new Map();

/**
 * @param {string} key
 * @param {() => Intl.NumberFormat | Intl.DateTimeFormat} make
 */
function cached(key, make) {
    if (!cache.has(key)) {
        let f = null;
        try { f = make(); } catch { f = null; } // an unknown currency code: no format, plain number
        if (cache.size > 200) cache.clear();
        cache.set(key, f);
    }
    return cache.get(key) ?? null;
}

/**
 * @param {SheetFormat} format
 * @param {'nl'|'en'} locale
 */
function numberFormatter(format, locale) {
    const decimals = format.decimals ?? DEFAULT_DECIMALS[format.type];
    /** @type {Intl.NumberFormatOptions} */
    const opts = { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: format.grouping !== false };
    if (format.type === 'percent') opts.style = 'percent';
    if (format.type === 'currency') { opts.style = 'currency'; opts.currency = format.currency || 'EUR'; }
    return /** @type {Intl.NumberFormat | null} */ (cached(`n|${locale}|${JSON.stringify(opts)}`, () => new Intl.NumberFormat(INTL_LOCALES[locale], opts)));
}

/** @param {'nl'|'en'} locale */
function dateFormatter(locale) {
    const opts = locale === 'nl'
        ? /** @type {const} */ ({ day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
        : /** @type {const} */ ({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return /** @type {Intl.DateTimeFormat | null} */ (cached(`d|${locale}`, () => new Intl.DateTimeFormat(INTL_LOCALES[locale], opts)));
}

/**
 * A computed cell value as its format shows it, in the sheet's locale; null
 * when the format does not apply (text, an error, no format), so the caller
 * shows what it showed before.
 * @param {unknown} value  the computed value (a number, or ISO date text for a date format)
 * @param {SheetFormat | null | undefined} format
 * @param {'nl'|'en'} locale
 * @returns {{ text: string, negative: boolean } | null}
 */
export function formatCellValue(value, format, locale) {
    if (!format) return null;
    const loc = locale === 'nl' ? 'nl' : 'en';
    return format.type === 'date' ? dateText(value, loc) : numberText(value, format, loc);
}

/**
 * @param {unknown} value  a serial number or ISO date text
 * @param {'nl'|'en'} loc
 * @returns {{ text: string, negative: boolean } | null}
 */
function dateText(value, loc) {
    const serial = typeof value === 'number' ? value : isoDateSerial(value);
    if (serial === null || !Number.isFinite(serial) || serial < 1) return null;
    const f = dateFormatter(loc);
    return f ? { text: f.format(new Date(EXCEL_EPOCH + Math.floor(serial) * 86_400_000)), negative: false } : null;
}

/**
 * @param {unknown} value
 * @param {SheetFormat} format  not a date format
 * @param {'nl'|'en'} loc
 * @returns {{ text: string, negative: boolean } | null}
 */
function numberText(value, format, loc) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const f = numberFormatter(format, loc);
    if (!f) return null;
    // A number that rounds to zero (-0.001 with two decimals) shows no minus and is no negative number.
    const decimals = format.decimals ?? DEFAULT_DECIMALS[format.type];
    const shown = Number((Math.abs(value) * (format.type === 'percent' ? 100 : 1)).toFixed(decimals));
    const negative = value < 0 && shown !== 0;
    return { text: f.format(negative ? value : Math.abs(value)), negative };
}
