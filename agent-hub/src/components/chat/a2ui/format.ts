/**
 * Figures in a surface, written the way the person reads them: their own locale's digits, separators, currency and
 * dates (Intl). A value that is not what its format expects (text in a number column) shows as it was sent.
 */

export type CellFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

const FORMATS: readonly CellFormat[] = ['text', 'number', 'currency', 'date', 'percent'];

export function cellFormatOf(value: unknown): CellFormat {
    return typeof value === 'string' && (FORMATS as readonly string[]).includes(value) ? (value as CellFormat) : 'text';
}

/** Whether a format right-aligns by default (figures line up on their last digit). */
export function isNumericFormat(format: CellFormat): boolean {
    return format === 'number' || format === 'currency' || format === 'percent';
}

/** A number, or a string that is exactly one ('1234.5', '-3'); anything else is null. */
export function toNumber(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
}

/**
 * The locale a Table or Chart writes its figures in: its own `locale` (a BCP-47 tag such as nl-NL, the language of
 * the conversation) when Intl knows it, else the app's.
 */
export function figureLocale(own: string, fallback: string): string {
    const tag = own.trim();
    if (!tag) return fallback;
    try {
        return Intl.NumberFormat.supportedLocalesOf([tag]).length > 0 ? tag : fallback;
    } catch {
        return fallback;
    }
}

/** An Intl formatter for the locale, or for en-US when the locale is not one Intl knows. */
function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
    try {
        return new Intl.NumberFormat(locale || 'en-US', options);
    } catch {
        return new Intl.NumberFormat('en-US', options);
    }
}

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    try {
        return new Intl.DateTimeFormat(locale || 'en-US', options);
    } catch {
        return new Intl.DateTimeFormat('en-US', options);
    }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function formatDateValue(value: unknown, locale: string): string | null {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    // A calendar date is the same day everywhere: read and written in UTC, so no time zone moves it.
    if (DATE_ONLY.test(text)) {
        const d = new Date(`${text}T00:00:00Z`);
        return Number.isNaN(d.getTime()) ? null : dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
    }
    if (DATE_TIME.test(text)) {
        const d = new Date(text);
        return Number.isNaN(d.getTime()) ? null : dateFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
    }
    return null;
}

const CURRENCY_CODE = /^[A-Z]{3}$/;

/** An amount in a currency, or null when Intl does not know the code (the caller writes the plain amount). */
function formatCurrency(n: number, code: string, locale: string): string | null {
    try {
        return numberFormat(locale, { style: 'currency', currency: code }).format(n);
    } catch {
        return null;
    }
}

/**
 * One value in a format. `percent` takes a fraction (0.25 is 25 %); `currency` the ISO code given, or two decimals
 * without a symbol when there is none.
 */
export function formatValue(value: unknown, format: CellFormat, opts: { locale: string; currency?: string }): string {
    if (value == null) return '';
    const raw = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
    if (format === 'text') return raw;
    if (format === 'date') return formatDateValue(value, opts.locale) ?? raw;
    const n = toNumber(value);
    if (n === null) return raw;
    if (format === 'percent') return numberFormat(opts.locale, { style: 'percent', maximumFractionDigits: 1 }).format(n);
    if (format === 'currency') {
        const code = (opts.currency ?? '').trim().toUpperCase();
        const amount = CURRENCY_CODE.test(code) ? formatCurrency(n, code, opts.locale) : null;
        if (amount !== null) return amount;
        return numberFormat(opts.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    }
    return numberFormat(opts.locale, { maximumFractionDigits: 2 }).format(n);
}

/**
 * A chart's figures carry a real minus sign (U+2212): the hyphen most locales write is short and sits apart from the
 * digits in tabular figures ("- 10").
 */
const withMinus = (text: string) => text.replace(/-/g, '\u2212');

/** A number for an axis tick, grouped in the locale: in full under 10,000, compact above (12K, 4.2M). */
export function formatTick(n: number, locale: string): string {
    const compact = Math.abs(n) >= 10000;
    return withMinus(numberFormat(locale, compact ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 2 }).format(n));
}

/** A number in a chart's readout and text alternative. */
export function formatChartValue(n: number, locale: string): string {
    return withMinus(numberFormat(locale, { maximumFractionDigits: 2 }).format(n));
}
