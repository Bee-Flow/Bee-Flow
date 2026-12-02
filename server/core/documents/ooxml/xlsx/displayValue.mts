/**
 * A cell's value as the sheet shows it: numbers and dates through their number format
 * (the SSF formatter of the spreadsheet library the server already ships), booleans as
 * TRUE/FALSE, error values as they are, text through the text section of its format.
 *
 *   displayText(raw, look, date1904)        the shown text ('' for an empty cell), en-US form
 *   displayText(raw, look, date1904, loc)   in the reader's language (./displayLocale.mts):
 *                                           separators, the short date of 14 and 22, month and
 *                                           day names, TRUE/FALSE and error values
 *
 * Approximations: without a language the locale-dependent built-in formats (14, 22) show their
 * en-US form; "General" rounds to 11 significant digits but does not adapt to the column
 * width (no ####); "*" fill characters and "_" padding are single characters, not widths.
 */
import { createRequire } from 'node:module';
import type { RawValue } from './cellRead.mts';
import type { Look } from './cellLook.mts';
import { localNames, localNumber, type DisplayLocale } from './displayLocale.mts';
import { isDateFormat } from './numFmt.mts';

const nodeRequire = createRequire(import.meta.url);

interface Ssf {
    format(fmt: string | number, value: unknown, options?: { date1904?: boolean }): string;
}

let ssf: Ssf | null = null;
function formatter(): Ssf {
    ssf ??= (nodeRequire('@e965/xlsx') as { SSF: Ssf }).SSF;
    return ssf;
}

function formatted(code: string | number, value: number | string, date1904: boolean): string | null {
    try {
        return formatter().format(code, value, { date1904 });
    } catch {
        return null;
    }
}

/** The format code a cell is shown with; the short date of the language for the built-in 14 and 22. */
function codeOf(look: Look, loc: DisplayLocale | undefined): string | number {
    if (loc && look.numFmtId === 14) return loc.shortDate;
    if (loc && look.numFmtId === 22) return `${loc.shortDate} hh:mm`;
    return look.numberFormat ?? (look.numFmtId ? look.numFmtId : 'General');
}

/** A number through its format code, in `loc`'s language when given. */
function numberText(n: number, look: Look, code: string | number, date1904: boolean, loc: DisplayLocale | undefined): string {
    const text = formatted(code, n, date1904) ?? String(n);
    if (!loc) return text;
    return isDateFormat(look.numFmtId, typeof code === 'string' ? code : undefined) ? localNames(text, loc) : localNumber(text, loc);
}

/** TRUE/FALSE and error values, in `loc`'s language when given. */
function wordText(kind: 'boolean' | 'error', value: unknown, loc: DisplayLocale | undefined): string {
    const code = String(value);
    if (kind === 'error') return loc && Object.hasOwn(loc.errors, code) ? loc.errors[code] as string : code;
    if (value) return loc?.trueText ?? 'TRUE';
    return loc?.falseText ?? 'FALSE';
}

/** The shown text of a raw cell value with the cell's look (its number format), in `loc`'s language when given. */
export function displayText(raw: RawValue, look: Look, date1904: boolean, loc?: DisplayLocale): string {
    const { kind, value } = raw;
    if (value === null || kind === 'empty') return '';
    if (kind === 'boolean' || kind === 'error') return wordText(kind, value, loc);
    const code = codeOf(look, loc);
    if (kind !== 'string') return numberText(Number(value), look, code, date1904, loc);
    if (typeof code === 'string' && code.includes('@')) return formatted(code, String(value), date1904) ?? String(value);
    return String(value);
}
