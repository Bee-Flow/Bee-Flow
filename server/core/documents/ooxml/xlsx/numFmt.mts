/**
 * Number formats: the built-in ids every workbook has without declaring them, the
 * question "does this format show a date or a time", and serial date numbers in
 * both date systems (1900, with Excel's phantom 29 February 1900, and 1904).
 */

export const BUILTIN_NUMBER_FORMATS: Readonly<Record<number, string>> = Object.freeze({
    0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?',
    13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
    20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)',
    40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
});

/** Built-in ids that show a date or time whatever the locale renders them as. */
const BUILTIN_DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** The built-in id of a format code, or undefined. */
export function builtinIdOf(code: string): number | undefined {
    for (const [id, builtin] of Object.entries(BUILTIN_NUMBER_FORMATS)) if (builtin === code) return Number(id);
    return undefined;
}

const ELAPSED = new Set(['h', 'hh', 'm', 'mm', 's', 'ss']);

/** "[h]" and the like show elapsed time; other bracketed parts (colours, locales) show nothing. */
function elapsedTimeLetters(inner: string): string {
    const lower = inner.toLowerCase();
    return ELAPSED.has(lower) ? lower : '';
}

/** The code with quoted text, escaped characters and [bracketed] parts (colours, locales) removed. */
function codeLetters(code: string): string {
    let out = '';
    let i = 0;
    while (i < code.length) {
        const ch = code[i] as string;
        if (ch === '"') {
            const close = code.indexOf('"', i + 1);
            i = close < 0 ? code.length : close + 1;
        } else if (ch === '\\' || ch === '_' || ch === '*') {
            i += 2;
        } else if (ch === '[') {
            const close = code.indexOf(']', i + 1);
            out += elapsedTimeLetters(close < 0 ? '' : code.slice(i + 1, close));
            i = close < 0 ? code.length : close + 1;
        } else {
            out += ch.toLowerCase();
            i += 1;
        }
    }
    return out;
}

/** True when a format shows its number as a date or time. */
export function isDateFormat(id: number, code: string | undefined): boolean {
    if (BUILTIN_DATE_IDS.has(id)) return true;
    if (!code || code === 'General') return false;
    const letters = codeLetters(code.split(';')[0] as string);
    for (const ch of letters) if (ch === 'd' || ch === 'm' || ch === 'y' || ch === 'h' || ch === 's') return true;
    return false;
}

const MS_PER_DAY = 86_400_000;
const EPOCH_1900 = Date.UTC(1899, 11, 30);
const EPOCH_1904 = Date.UTC(1904, 0, 1);

/** An ISO date-time ("2026-01-31", "2026-01-31T14:30") as text, from a serial number. */
export function serialToIso(serial: number, date1904: boolean): string {
    const days = date1904 ? serial : serial < 60 ? serial + 1 : serial;
    const ms = Math.round(((date1904 ? EPOCH_1904 : EPOCH_1900) + days * MS_PER_DAY) / 1000) * 1000;
    const iso = new Date(ms).toISOString();
    if (serial % 1 === 0) return iso.slice(0, 10);
    return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : iso.slice(0, 19);
}

function digitsOnly(text: string): boolean {
    if (!text) return false;
    for (const ch of text) if (ch < '0' || ch > '9') return false;
    return true;
}

function parseIsoParts(iso: string): number[] | null {
    const [date, time = '00:00:00'] = iso.split('T');
    const d = (date ?? '').split('-');
    const t = time.split(':');
    if (d.length !== 3 || t.length < 2 || t.length > 3) return null;
    const parts = [...d, ...t, ...(t.length === 2 ? ['0'] : [])];
    return parts.every(digitsOnly) ? parts.map(Number) : null;
}

/** The serial number of an ISO date ("2026-01-31" or "2026-01-31T14:30[:00]"), or null when not one. */
export function isoToSerial(iso: string, date1904: boolean): number | null {
    const p = parseIsoParts(iso.trim());
    if (!p) return null;
    const [y, mo, d, h, mi, s] = p as [number, number, number, number, number, number];
    const ms = Date.UTC(y, mo - 1, d, h, mi, s);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
    const days = (ms - (date1904 ? EPOCH_1904 : EPOCH_1900)) / MS_PER_DAY;
    const serial = date1904 ? days : days < 61 ? days - 1 : days;
    return serial >= 0 ? serial : null;
}
