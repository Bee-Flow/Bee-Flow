/**
 * How a source writes its dates and numbers, per column: the order of day, month and year
 * ("10-01-2026" is the 10th of January written day first), and the decimal sign ("6588,83" with a
 * comma, "1.234,50" with a point between the thousands). A spreadsheet program on a Dutch machine
 * writes a CSV that way; an export elsewhere writes 01/10/2026 and 6,588.83.
 *
 *   detectFormat  what a column's values say, from the inspection's sample: a number with its
 *                 decimal sign, or a date (or date and time) with its order. Year first is read
 *                 at once; day or month first only when a value proves it (a day above 12): else
 *                 the answer is ambiguous and the owner chooses.
 *   parseNumber / parseDate / parseDateTime  one value under a chosen format, or null.
 *
 * The chosen format goes into the source's load block (`load.formats: { <field>: { date?,
 * decimal? } }`, dataModel/warehouseValidate.mts), and a load, a test load and the wizard's trial
 * read each value with it (rawRows.mts). Without a format a value is read as before.
 *
 * Pure: no imports.
 */

export type DateOrder = 'dmy' | 'mdy' | 'ymd';
export type DecimalSign = ',' | '.';
/** The format of one column: how its dates and numbers are written. */
export type ValueFormat = { date?: DateOrder; decimal?: DecimalSign };
/** What an inspection proposes for a column; `ambiguous`: the values fit more than one format, so the owner chooses. */
export type Detected = { type: 'number' | 'date' | 'datetime'; format: ValueFormat; ambiguous?: boolean };

export const DATE_ORDERS: readonly DateOrder[] = Object.freeze(['dmy', 'mdy', 'ymd']);
export const DECIMAL_SIGNS: readonly DecimalSign[] = Object.freeze([',', '.']);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What may stand between the thousands besides the other sign: a space (also a fixed one) or an apostrophe. */
const THOUSANDS_BY_DECIMAL: Readonly<Record<DecimalSign, RegExp>> = Object.freeze({ ',': /[.\s\u00a0\u202f']/, '.': /[,\s\u00a0\u202f']/ });
const DIGITS = /^\d+$/;

/**
 * The digits of the whole part of a number, or null: either plain digits, or groups of three after a
 * first group of one to three, split by one thousands sign. A leading zero is not a number ("06
 * 12345678" is a phone number, "0123" a code): only "0" itself, before the decimal sign.
 */
function wholeDigits(whole: string, decimal: DecimalSign): string | null {
    const groups = whole.split(THOUSANDS_BY_DECIMAL[decimal]);
    const grouped = groups.length > 1 && /^\d{1,3}$/.test(groups[0]) && groups.slice(1).every((g) => /^\d{3}$/.test(g));
    if (!grouped && !DIGITS.test(whole)) return null;
    const digits = groups.join('');
    return digits.length > 1 && digits[0] === '0' ? null : digits;
}

/**
 * A number written with `decimal` as its decimal sign (and the other sign, a space or an apostrophe
 * between groups of three thousands); null when it is not. A leading "+" is not read: "+31612345678"
 * is a phone number.
 */
export function parseNumber(text: string, decimal: DecimalSign): number | null {
    const s = text.trim();
    const negative = s.startsWith('-');
    const [whole, fraction, extra] = (negative ? s.slice(1) : s).split(decimal);
    if (extra !== undefined || !whole || (fraction !== undefined && !DIGITS.test(fraction))) return null;
    const digits = wholeDigits(whole, decimal);
    if (digits === null) return null;
    const n = Number(`${negative ? '-' : ''}${digits}${fraction !== undefined ? `.${fraction}` : ''}`);
    return Number.isFinite(n) ? n : null;
}

type Parts = { y: number; m: number; d: number; time: [number, number, number] | null };

const DATE_TEXT = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function daysIn(y: number, m: number): number {
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Year, month and day of the three numbers of a date written in `order`, as written; null when the year is not four digits there. */
function ordered(a: string, b: string, c: string, order: DateOrder): [string, string, string] | null {
    if (order === 'ymd') return a.length === 4 ? [a, b, c] : null;
    if (c.length !== 4 || a.length > 2) return null;
    return order === 'dmy' ? [c, b, a] : [c, a, b];
}

/** The time after a date, checked; undefined when it is not a time of day. */
function timeOf(m: RegExpExecArray): Parts['time'] | undefined {
    if (m[4] === undefined) return null;
    const time: [number, number, number] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
    return time[0] > 23 || time[1] > 59 || time[2] > 59 ? undefined : time;
}

/** The parts of a date written in `order`, checked to be a real day; null when it is not one. */
function dateParts(text: string, order: DateOrder): Parts | null {
    const m = DATE_TEXT.exec(text.trim());
    const ymd = m ? ordered(m[1], m[2], m[3], order) : null;
    if (!m || !ymd) return null;
    const [year, month, day] = ymd.map(Number);
    if (ymd[2].length > 2 || month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null;
    const time = timeOf(m);
    return time === undefined ? null : { y: year, m: month, d: day, time };
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** A date written in `order` as yyyy-mm-dd; null when it is not one (a time after it is left out). */
export function parseDate(text: string, order: DateOrder): string | null {
    const p = dateParts(text, order);
    return p ? `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}` : null;
}

/** A date and time written in `order` as an ISO time (the server's time zone, as a load reads one without a zone); a date alone is its midnight. */
export function parseDateTime(text: string, order: DateOrder): string | null {
    const p = dateParts(text, order);
    if (!p) return null;
    const [h, mi, s] = p.time ?? [0, 0, 0];
    const t = Date.parse(`${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}T${pad(h)}:${pad(mi)}:${pad(s)}`);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

const fitsAll = (values: readonly string[], ok: (v: string) => boolean): boolean => values.length > 0 && values.every(ok);

function numberFormat(values: readonly string[]): Detected | null {
    const point = fitsAll(values, (v) => parseNumber(v, '.') !== null);
    const comma = fitsAll(values, (v) => parseNumber(v, ',') !== null);
    if (!point && !comma) return null;
    if (point !== comma) return { type: 'number', format: { decimal: point ? '.' : ',' } };
    // Both read every value: plain whole numbers are the same either way; "1,234" is not, so the owner chooses.
    const signed = values.some((v) => v.includes('.') || v.includes(','));
    return signed ? { type: 'number', format: {}, ambiguous: true } : { type: 'number', format: { decimal: '.' } };
}

function dateFormat(values: readonly string[]): Detected | null {
    const fits = DATE_ORDERS.filter((o) => fitsAll(values, (v) => dateParts(v, o) !== null));
    if (!fits.length) return null;
    const type = values.some((v) => DATE_TEXT.exec(v.trim())?.[4] !== undefined) ? 'datetime' : 'date';
    if (fits.includes('ymd')) return { type, format: { date: 'ymd' } };
    if (fits.length === 1) return { type, format: { date: fits[0] } };
    // Day or month first: no value says which (every day is 12 or lower), so the owner chooses.
    return { type, format: {}, ambiguous: true };
}

/** What the text values of a column say about their format; null when they are not all numbers or all dates. */
export function detectFormat(values: readonly string[]): Detected | null {
    const texts = values.map((v) => v.trim()).filter(Boolean);
    if (!texts.length) return null;
    return dateFormat(texts) ?? numberFormat(texts);
}

/** The format a load block names for a field, or undefined. */
export function formatOf(load: unknown, fieldKey: string): ValueFormat | undefined {
    const formats = isObject(load) && isObject(load.formats) ? load.formats : null;
    const f = formats && isObject(formats[fieldKey]) ? formats[fieldKey] as Obj : null;
    if (!f) return undefined;
    const out: ValueFormat = {};
    if (DATE_ORDERS.includes(f.date as DateOrder)) out.date = f.date as DateOrder;
    if (DECIMAL_SIGNS.includes(f.decimal as DecimalSign)) out.decimal = f.decimal as DecimalSign;
    return out.date || out.decimal ? out : undefined;
}

/** The errors of a load block's `formats` (dataModel/warehouseValidate.mts asks): per field of the target, a date order and a decimal sign. */
export function formatsErrors(formats: unknown, fieldKeys: ReadonlySet<string>, where: string): string[] {
    if (!isObject(formats)) return [`${where} must be an object { <field>: { date?, decimal? } }`];
    const out: string[] = [];
    for (const [key, f] of Object.entries(formats)) {
        if (!fieldKeys.has(key)) out.push(`${where} names "${key}", not a field of the target table`);
        if (!isObject(f)) { out.push(`${where}.${key} must be { date?, decimal? }`); continue; }
        const extra = Object.keys(f).filter((k) => k !== 'date' && k !== 'decimal');
        if (extra.length) out.push(`${where}.${key} has unknown keys: ${extra.join(', ')}`);
        if (f.date !== undefined && !DATE_ORDERS.includes(f.date as DateOrder)) out.push(`${where}.${key}.date must be one of ${DATE_ORDERS.join(', ')}`);
        if (f.decimal !== undefined && !DECIMAL_SIGNS.includes(f.decimal as DecimalSign)) out.push(`${where}.${key}.decimal must be "," or "."`);
    }
    return out;
}
