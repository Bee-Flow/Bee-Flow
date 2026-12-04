/**
 * A workbook's number format codes as the number formats of a spreadsheet document
 * (shared/expr/sheetFormat.mjs), for the import (core/documents/sheetImport.js).
 *
 * Only the common cases are understood: percentages, fixed decimals with or without a thousands
 * separator, currency amounts (a €, $ or £ as literal text, quoted, escaped or as a [$€-413] locale
 * tag, also in Excel's accounting layout), a [Red] negative section, and dates. Anything else
 * (scientific, fractions, time-only, text with a unit, conditions) gives null: that cell keeps its
 * value and shows it unformatted, as before.
 *
 * Pure, no I/O.
 */
import { formatRangeText, MAX_FORMAT_RANGES, type SheetFormat, type SheetFormatEntry } from '../../shared/expr/sheetFormat.mjs';

const SYMBOLS: Record<string, string> = { '€': 'EUR', '$': 'USD', '£': 'GBP', EUR: 'EUR', USD: 'USD', GBP: 'GBP' };
const IGNORED = new Set([' ', '-', '+', '(', ')']);
const PLACEHOLDERS = new Set(['0', '#', '?', ',', '.']);

/** The code split into its sections at ";" outside quotes and brackets. */
function sections(code: string): string[] {
    const out: string[] = [];
    let current = '';
    let quoted = false;
    let bracket = false;
    for (let i = 0; i < code.length; i += 1) {
        const ch = code[i] as string;
        if (ch === '\\' && !quoted) { current += ch + (code[i + 1] ?? ''); i += 1; continue; }
        if (ch === '"' && !bracket) quoted = !quoted;
        else if (ch === '[' && !quoted) bracket = true;
        else if (ch === ']' && !quoted) bracket = false;
        if (ch === ';' && !quoted && !bracket) { out.push(current); current = ''; continue; }
        current += ch;
    }
    out.push(current);
    return out;
}

/** The letters of a section outside quotes, escapes, fills, padding and [brackets], lower case. */
function letters(section: string): string {
    let out = '';
    for (let i = 0; i < section.length; i += 1) {
        const ch = section[i] as string;
        if (ch === '"') { const close = section.indexOf('"', i + 1); i = close < 0 ? section.length : close; }
        else if (ch === '\\' || ch === '_' || ch === '*') i += 1;
        else if (ch === '[') { const close = section.indexOf(']', i + 1); i = close < 0 ? section.length : close; }
        else if (ch.toLowerCase() !== ch.toUpperCase()) out += ch.toLowerCase();
    }
    return out;
}

/** A date format shows a day or a year; a time-only format (h:mm, [h]:mm:ss) is not taken. */
function isDateSection(section: string): boolean {
    const l = letters(section);
    return l.length > 0 && [...l].every((ch) => 'dmyhsape/'.includes(ch)) && (l.includes('d') || l.includes('y'));
}

/** A colour tag ([Red], [Blue], [Color10]) is only a look; the layer keeps [Red] negatives from the second section. */
function isColour(inner: string): boolean {
    const l = inner.toLowerCase();
    return ['black', 'blue', 'cyan', 'green', 'magenta', 'red', 'white', 'yellow'].includes(l) || l.startsWith('color');
}

interface NumberParts { body: string; currency: string | null; percent: boolean }

/** The currency of a [$…] locale tag: '' for a tag without a symbol, null for one that is not understood. */
function tagCurrency(inner: string): string | null {
    if (!inner.startsWith('$')) return null;
    const dash = inner.indexOf('-');
    const symbol = (dash < 0 ? inner.slice(1) : inner.slice(1, dash)).trim();
    if (!symbol) return '';
    return SYMBOLS[symbol.toUpperCase()] ?? SYMBOLS[symbol] ?? null;
}

/** Note a currency; false when the code names a second, different one. */
function takeCurrency(parts: NumberParts, code: string): boolean {
    if (parts.currency && parts.currency !== code) return false;
    parts.currency = code;
    return true;
}

/** A quoted literal: nothing, or a currency symbol. Returns the index of its closing quote, or -1. */
function quoted(section: string, i: number, parts: NumberParts): number {
    const close = section.indexOf('"', i + 1);
    if (close < 0) return -1;
    const text = section.slice(i + 1, close).trim();
    if (!text) return close;
    const code = SYMBOLS[text];
    return code && takeCurrency(parts, code) ? close : -1;
}

/** A [bracketed] part: a locale tag with or without a currency, or a colour. Returns the index of its "]", or -1. */
function bracketed(section: string, i: number, parts: NumberParts): number {
    const close = section.indexOf(']', i + 1);
    if (close < 0) return -1;
    const inner = section.slice(i + 1, close);
    if (!inner.startsWith('$')) return isColour(inner) ? close : -1; // a condition ([<0]) or an elapsed time ([h]) is not taken
    const code = tagCurrency(inner);
    if (code === null || (code && !takeCurrency(parts, code))) return -1;
    return close;
}

/** An escaped character: a currency symbol or a separator. Returns its index, or -1. */
function escaped(section: string, i: number, parts: NumberParts): number {
    const next = section[i + 1] ?? '';
    const code = SYMBOLS[next];
    if (code) return takeCurrency(parts, code) ? i + 1 : -1;
    return IGNORED.has(next) ? i + 1 : -1;
}

/** One plain character. False when it is something this layer does not show. */
function plain(ch: string, parts: NumberParts): boolean {
    const code = SYMBOLS[ch];
    if (code) return takeCurrency(parts, code);
    if (ch === '%') { parts.percent = true; return true; }
    if (PLACEHOLDERS.has(ch)) { parts.body += ch; return true; }
    return IGNORED.has(ch);
}

/** Walk one section; null when it holds anything this layer does not show. */
function numberParts(section: string): NumberParts | null {
    const parts: NumberParts = { body: '', currency: null, percent: false };
    for (let i = 0; i < section.length; i += 1) {
        const ch = section[i] as string;
        let at = i;
        if (ch === '_' || ch === '*') at = i + 1; // padding and fill take the next character along
        else if (ch === '\\') at = escaped(section, i, parts);
        else if (ch === '"') at = quoted(section, i, parts);
        else if (ch === '[') at = bracketed(section, i, parts);
        else if (!plain(ch, parts)) at = -1;
        if (at < 0) return null;
        i = at;
    }
    return parts;
}

/** Decimals and thousands separator of the digit placeholders ("#,##0.00"); null for an uncommon shape. */
function digitsOf(body: string): { decimals: number; grouping: boolean } | null {
    if (!body.includes('0') && !body.includes('#')) return null;
    const dot = body.indexOf('.');
    const whole = dot < 0 ? body : body.slice(0, dot);
    const fraction = dot < 0 ? '' : body.slice(dot + 1);
    // A trailing comma scales by a thousand; a second dot or a comma in the decimals is no common format.
    if (whole.endsWith(',') || fraction.includes('.') || fraction.includes(',')) return null;
    return { decimals: fraction.length, grouping: whole.includes(',') };
}

/**
 * The format of an Excel number format code ('0.00%', '[$€-413] #,##0.00', '#,##0;[Red]-#,##0',
 * 'dd-mm-yyyy'), or null when it is General, text, or not one of the common cases.
 */
export function formatFromExcelCode(code: unknown): SheetFormat | null {
    if (typeof code !== 'string' || !code.trim() || code.trim().toLowerCase() === 'general') return null;
    const [first = '', second = ''] = sections(code);
    if (isDateSection(first)) return { type: 'date' };
    const parts = numberParts(first);
    const digits = parts && digitsOf(parts.body);
    if (!parts || !digits) return null;
    const { decimals, grouping } = digits;
    const plainDigits = grouping ? {} : { grouping: false as const };
    let format: SheetFormat;
    if (parts.percent) format = { type: 'percent', decimals };
    else if (parts.currency) format = { type: 'currency', currency: parts.currency, decimals, ...plainDigits };
    else if (decimals === 0) format = { type: 'integer', ...plainDigits };
    else format = { type: 'decimal', decimals, ...plainDigits };
    return second.toLowerCase().includes('[red]') ? { ...format, negativeRed: true } : format;
}

interface Run { c0: number; c1: number; r0: number; r1: number; key: string; format: SheetFormat }

/**
 * A grid of formats (rows, then columns; null = none) packed into ranges: the runs down each
 * column, and a run next to the same run in the column before it joined into one rectangle. At
 * most MAX_FORMAT_RANGES; what does not fit shows unformatted.
 */
export function formatRangesOf(grid: (SheetFormat | null)[][]): SheetFormatEntry[] {
    const width = grid.reduce((n, row) => Math.max(n, row.length), 0);
    const done: Run[] = [];
    let open: Run[] = [];
    for (let c = 0; c < width; c += 1) {
        const runs: Run[] = [];
        let run: Run | null = null;
        for (let r = 0; r <= grid.length; r += 1) {
            const f = r < grid.length ? grid[r]?.[c] ?? null : null;
            const key = f ? JSON.stringify(f) : '';
            if (run && run.key === key) { run.r1 = r; continue; }
            if (run) runs.push(run);
            run = f ? { c0: c, c1: c, r0: r, r1: r, key, format: f } : null;
        }
        const next: Run[] = [];
        for (const r of runs) {
            const left = open.find((o) => o.r0 === r.r0 && o.r1 === r.r1 && o.key === r.key);
            if (left) { left.c1 = c; next.push(left); } else { done.push(r); next.push(r); }
        }
        open = next;
    }
    return done
        .sort((a, b) => a.c0 - b.c0 || a.r0 - b.r0)
        .slice(0, MAX_FORMAT_RANGES)
        .map((r) => ({ range: formatRangeText(r), format: r.format }));
}
