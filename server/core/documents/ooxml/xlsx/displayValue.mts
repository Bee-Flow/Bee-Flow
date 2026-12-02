/**
 * A cell's value as the sheet shows it: numbers and dates through their number format
 * (the SSF formatter of the spreadsheet library the server already ships), booleans as
 * TRUE/FALSE, error values as they are, text through the text section of its format.
 *
 *   displayText(raw, look, date1904)   the shown text ('' for an empty cell)
 *
 * Approximations: the locale-dependent built-in formats (14, 22 and the like) show their
 * en-US form; "General" rounds to 11 significant digits but does not adapt to the column
 * width (no ####); "*" fill characters and "_" padding are single characters, not widths.
 */
import { createRequire } from 'node:module';
import type { RawValue } from './cellRead.mts';
import type { Look } from './cellLook.mts';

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

/** The shown text of a raw cell value with the cell's look (its number format). */
export function displayText(raw: RawValue, look: Look, date1904: boolean): string {
    const { kind, value } = raw;
    if (value === null || kind === 'empty') return '';
    if (kind === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (kind === 'error') return String(value);
    const code = look.numberFormat ?? (look.numFmtId ? look.numFmtId : 'General');
    if (kind === 'string') {
        if (typeof code === 'string' && code.includes('@')) return formatted(code, String(value), date1904) ?? String(value);
        return String(value);
    }
    const n = Number(value);
    return formatted(code, n, date1904) ?? String(n);
}
