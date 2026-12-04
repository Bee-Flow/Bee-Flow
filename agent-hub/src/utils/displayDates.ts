/**
 * The three ways a date is written on screen, in the interface's language (member round 2026-12-04: one meeting
 * read "27 nov, 15:19" in the list, "27 nov 2026" in its project, "29 nov 18:40" in a library):
 *
 *   shortDate  "27 nov"            a day in a list or a chip; the year only when it is not this year
 *   listDate   "27 nov, 15:19"     a row that came in at a moment (a meeting, a changed file)
 *   longDate   "vrijdag 27 november 2026 om 15:19"   the item's own page, written out
 *
 * Plain English is written the British way (day before month), like the rest of the product. Anything that is not a
 * date gives ''. Pure: no React, so lists, tests and helpers all use the same words.
 */
type DateInput = string | number | Date | null | undefined;

function tagOf(locale: string | null | undefined): string {
    const tag = (locale || 'en').trim() || 'en';
    return tag === 'en' ? 'en-GB' : tag;
}

function toDate(value: DateInput): Date | null {
    if (value === null || value === undefined || value === '') return null;
    if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}

function format(d: Date, locale: string | null | undefined, options: Intl.DateTimeFormatOptions): string {
    try {
        return new Intl.DateTimeFormat(tagOf(locale), options).format(d);
    } catch {
        return new Intl.DateTimeFormat('en-GB', options).format(d);
    }
}

export function shortDate(value: DateInput, locale: string | null | undefined, opts: { year?: 'always' | 'other-years'; now?: Date } = {}): string {
    const d = toDate(value);
    if (!d) return '';
    const year = opts.year === 'always' || d.getFullYear() !== (opts.now ?? new Date()).getFullYear();
    return format(d, locale, year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
}

export function listDate(value: DateInput, locale: string | null | undefined, opts: { now?: Date } = {}): string {
    const d = toDate(value);
    if (!d) return '';
    return `${shortDate(d, locale, opts)}, ${format(d, locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
}

export function longDate(value: DateInput, locale: string | null | undefined): string {
    const d = toDate(value);
    if (!d) return '';
    return format(d, locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
