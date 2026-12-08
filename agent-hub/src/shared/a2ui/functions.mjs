// @typecheck strict
/**
 * A2UI: the basic catalogue's functions on arguments that are already resolved (evaluate.mjs resolves bindings
 * and nested calls first, and runs formatString, openUrl and @index itself).
 *
 * The checks (required, regex, length, numeric, email) return a ValidationResult: `{ valid: true }`, or
 * `{ valid: false, code }` without a message, so the CheckRule's own message (or the renderer's text for the code)
 * is what the person reads. The formatters use Intl with the given locale (en-US when it is missing or unknown)
 * and give '' for a value they cannot read. Nothing here throws on bad input.
 */

import { calculateFormula } from './calculate.mjs';
import { REGEX_VALUE_CODE_POINTS } from './limits.mjs';
import { compileA2uiRegex } from './regex.mjs';
import { codePointLength, own } from './util.mjs';

/** @typedef {import('./index.mjs').A2uiValidationResult} A2uiValidationResult */

const DEFAULT_LOCALE = 'en-US';
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const DATE_TOKENS = /'(?:[^']|'')*'|yyyy|YYYY|yy|YY|MMMM|MMM|MM|M|EEEE|EEE|E|dd|d|HH|H|hh|h|mm|m|ss|s|a/g;
const WRITTEN = /^([+-]?\d{4,6})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2}))?)?)?/;
const TIME_ONLY = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const OFFSET = /([+-])(\d{2}):?(\d{2})$/;

/** @type {Map<string, string>} */
const locales = new Map();

/**
 * A locale Intl accepts and has data for, else en-US.
 * @param {unknown} locale
 * @returns {string}
 */
export function resolveLocale(locale) {
    if (typeof locale !== 'string' || !locale) return DEFAULT_LOCALE;
    let resolved = locales.get(locale);
    if (!resolved) {
        try {
            resolved = Intl.NumberFormat.supportedLocalesOf(locale).length ? locale : DEFAULT_LOCALE;
        } catch {
            resolved = DEFAULT_LOCALE;
        }
        if (locales.size > 64) locales.clear();
        locales.set(locale, resolved);
    }
    return resolved;
}

/**
 * A number from a number or a decimal string ('' and anything else: NaN).
 * @param {unknown} value
 */
export function toNumber(value) {
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'string' && NUMERIC.test(value.trim())) return Number(value.trim());
    return NaN;
}

/**
 * @param {boolean} valid
 * @param {string} code
 * @returns {A2uiValidationResult}
 */
function result(valid, code) {
    return valid ? { valid: true } : { valid: false, code };
}

/** @param {unknown} value */
function required(value) {
    const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
    return result(!empty, 'REQUIRED');
}

/**
 * @param {unknown} value
 * @param {unknown} pattern
 */
function regex(value, pattern) {
    const re = typeof pattern === 'string' ? compileA2uiRegex(pattern) : null;
    if (!re) return result(false, 'INVALID_PATTERN');
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- the pattern passed checkA2uiRegex (no nested, overlapping or ambiguous unbounded quantifiers) and the text is capped at REGEX_VALUE_CODE_POINTS
    const text = value === null || value === undefined ? '' : String(value);
    if (codePointLength(text) > REGEX_VALUE_CODE_POINTS) return result(false, 'PATTERN_MISMATCH');
    return result(re.test(text), 'PATTERN_MISMATCH');
}

/**
 * @param {unknown} value
 * @param {unknown} min
 * @param {unknown} max
 */
function length(value, min, max) {
    const len = typeof value === 'string' ? codePointLength(value) : Array.isArray(value) ? value.length : 0;
    if (typeof min === 'number' && len < min) return result(false, 'TOO_SHORT');
    if (typeof max === 'number' && len > max) return result(false, 'TOO_LONG');
    return result(true, '');
}

/**
 * @param {unknown} value
 * @param {unknown} min
 * @param {unknown} max
 */
function numeric(value, min, max) {
    const n = toNumber(value);
    if (!Number.isFinite(n)) return result(false, 'NOT_A_NUMBER');
    if (typeof min === 'number' && n < min) return result(false, 'TOO_SMALL');
    if (typeof max === 'number' && n > max) return result(false, 'TOO_LARGE');
    return result(true, '');
}

/**
 * @param {unknown} decimals
 * @returns {number | undefined}
 */
function fractionDigits(decimals) {
    const n = toNumber(decimals);
    return Number.isFinite(n) ? Math.min(20, Math.max(0, Math.trunc(n))) : undefined;
}

/**
 * @param {unknown} value
 * @param {unknown} decimals
 * @param {unknown} grouping
 * @param {string} locale
 */
function formatNumber(value, decimals, grouping, locale) {
    const n = toNumber(value);
    if (!Number.isFinite(n)) return '';
    const digits = fractionDigits(decimals);
    try {
        return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: grouping !== false }).format(n);
    } catch {
        return String(n);
    }
}

/**
 * @param {unknown} value
 * @param {unknown} currency
 * @param {unknown} decimals
 * @param {unknown} grouping
 * @param {string} locale
 */
function formatCurrency(value, currency, decimals, grouping, locale) {
    const n = toNumber(value);
    if (!Number.isFinite(n)) return '';
    const code = String(currency ?? '').trim().toUpperCase();
    const digits = fractionDigits(decimals);
    if (/^[A-Z]{3}$/.test(code)) {
        try {
            return new Intl.NumberFormat(locale, { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: grouping !== false }).format(n);
        } catch {
            // fall through to number + code
        }
    }
    const amount = formatNumber(n, digits ?? 2, grouping, locale);
    return code ? `${amount} ${code.slice(0, 8)}` : amount;
}

/**
 * The instant a value names, shifted so the UTC fields read the wall clock it was written with. Null when it is
 * not a date (or the written fields roll over, as 2026-02-30 would).
 * @param {unknown} value
 * @returns {Date | null}
 */
export function parseA2uiDate(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? new Date(value) : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const text = value.trim();
    const time = TIME_ONLY.exec(text);
    if (time) return parseA2uiDate(`1970-01-01T${text}`);
    const written = WRITTEN.exec(text);
    if (!written) return null;
    const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/.test(text);
    const instant = new Date(hasOffset ? text : `${text}${written[4] ? '' : 'T00:00:00'}Z`);
    if (Number.isNaN(instant.getTime())) return null;
    const off = OFFSET.exec(text);
    const minutes = off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) : 0;
    const shifted = new Date(instant.getTime() + minutes * 60000);
    const fields = [shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate(), shifted.getUTCHours(), shifted.getUTCMinutes(), shifted.getUTCSeconds()];
    for (let i = 1; i <= 6; i++) {
        if (written[i] !== undefined && Number(written[i]) !== fields[i - 1]) return null;
    }
    return shifted;
}

/** @type {Map<string, { monthsLong: string[], monthsShort: string[], daysLong: string[], daysShort: string[] }>} */
const dateNames = new Map();

/** @param {string} locale */
function namesFor(locale) {
    let names = dateNames.get(locale);
    if (!names) {
        /** @param {Intl.DateTimeFormatOptions} options @param {Date[]} dates */
        const render = (options, dates) => {
            const f = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
            return dates.map((d) => f.format(d));
        };
        const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2021, i, 15)));
        const days = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2021, 1, 28 + i)));
        names = { monthsLong: render({ month: 'long' }, months), monthsShort: render({ month: 'short' }, months), daysLong: render({ weekday: 'long' }, days), daysShort: render({ weekday: 'short' }, days) };
        if (dateNames.size > 32) dateNames.clear();
        dateNames.set(locale, names);
    }
    return names;
}

/**
 * @param {string} token
 * @param {Date} d
 * @param {ReturnType<typeof namesFor>} names
 * @returns {string}
 */
function dateToken(token, d, names) {
    if (token.startsWith("'")) return token.length === 2 ? "'" : token.slice(1, -1).replace(/''/g, "'");
    const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
    const h = d.getUTCHours();
    /** @type {Record<string, () => string>} */
    const table = {
        yyyy: () => String(d.getUTCFullYear()), YYYY: () => String(d.getUTCFullYear()),
        yy: () => String(d.getUTCFullYear()).slice(-2), YY: () => String(d.getUTCFullYear()).slice(-2),
        MMMM: () => names.monthsLong[d.getUTCMonth()], MMM: () => names.monthsShort[d.getUTCMonth()],
        MM: () => pad(d.getUTCMonth() + 1), M: () => String(d.getUTCMonth() + 1),
        EEEE: () => names.daysLong[d.getUTCDay()], EEE: () => names.daysShort[d.getUTCDay()], E: () => names.daysShort[d.getUTCDay()],
        dd: () => pad(d.getUTCDate()), d: () => String(d.getUTCDate()),
        HH: () => pad(h), H: () => String(h), hh: () => pad(h % 12 || 12), h: () => String(h % 12 || 12),
        mm: () => pad(d.getUTCMinutes()), m: () => String(d.getUTCMinutes()),
        ss: () => pad(d.getUTCSeconds()), s: () => String(d.getUTCSeconds()),
        a: () => (h < 12 ? 'AM' : 'PM'),
    };
    return table[token] ? table[token]() : token;
}

/**
 * @param {unknown} value
 * @param {unknown} format
 * @param {string} locale
 */
function formatDate(value, format, locale) {
    const d = parseA2uiDate(value);
    if (!d) return '';
    const pattern = typeof format === 'string' && format ? format : 'yyyy-MM-dd';
    if (pattern === 'ISO') return d.toISOString();
    const names = namesFor(locale);
    return pattern.replace(DATE_TOKENS, (token) => dateToken(token, d, names));
}

/**
 * @param {Record<string, unknown>} args
 * @param {string} locale
 */
function pluralize(args, locale) {
    const n = toNumber(args.value);
    /** @param {string} key */
    const form = (key) => own(args, key);
    let category = 'other';
    if (n === 0 && form('zero') !== undefined) category = 'zero';
    else if (n === 1 && form('one') !== undefined) category = 'one';
    else if (n === 2 && form('two') !== undefined) category = 'two';
    else if (Number.isFinite(n)) category = new Intl.PluralRules(locale).select(n);
    const text = form(category) ?? form('other');
    return text === undefined || text === null ? '' : String(text);
}

/** @type {Record<string, (args: Record<string, unknown>, locale: string) => unknown>} */
const RUNNERS = {
    required: (a) => required(a.value),
    regex: (a) => regex(a.value, a.pattern),
    length: (a) => length(a.value, a.min, a.max),
    numeric: (a) => numeric(a.value, a.min, a.max),
    email: (a) => result(typeof a.value === 'string' && EMAIL.test(a.value), 'INVALID_EMAIL'),
    formatNumber: (a, loc) => formatNumber(a.value, a.decimals, a.grouping, loc),
    formatCurrency: (a, loc) => formatCurrency(a.value, a.currency, a.decimals, a.grouping, loc),
    formatDate: (a, loc) => formatDate(a.value, a.format, loc),
    pluralize: (a, loc) => pluralize(a, loc),
    calculate: (a) => calculateFormula(a.formula, a.values),
    and: (a) => Array.isArray(a.values) && a.values.every((v) => v === true),
    or: (a) => Array.isArray(a.values) && a.values.some((v) => v === true),
    not: (a) => a.value !== true,
};

/**
 * Runs a basic function (not formatString, openUrl or @index) on resolved arguments. DynamicBoolean arguments are
 * already coerced to booleans. Undefined for any other name.
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @param {unknown} [locale]
 * @returns {unknown}
 */
export function runBasicFunction(name, args, locale) {
    const run = Object.prototype.hasOwnProperty.call(RUNNERS, name) ? RUNNERS[name] : undefined;
    if (!run) return undefined;
    try {
        return run(args, resolveLocale(locale));
    } catch {
        return undefined;
    }
}
