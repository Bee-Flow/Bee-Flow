// The month a date picker shows, as data: the weeks from Monday to Sunday (the week as most of Europe writes it),
// with the days of the months around it filling the first and last week, and the names of the month and the
// weekdays in the interface language. Kept apart from the picker so it is tested without rendering.

import { intlLocale } from '@/hooks/useLocaleFormat';

export interface CalendarDay {
    /** `YYYY-MM-DD`: a date key, so no time zone sneaks in. */
    key: string;
    day: number;
    inMonth: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dateKey = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** Year and month (0-based) of a date key, or of today when there is none. */
export function monthOf(key: string | null | undefined, now = new Date()): { year: number; month: number } {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(key || '');
    return m ? { year: Number(m[1]), month: Number(m[2]) - 1 } : { year: now.getFullYear(), month: now.getMonth() };
}

/** The month `delta` months on. */
export function shiftMonth(at: { year: number; month: number }, delta: number): { year: number; month: number } {
    const d = new Date(Date.UTC(at.year, at.month + delta, 1));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

/** The weeks of a month, Monday first, each seven days long. */
export function calendarWeeks(year: number, month: number): CalendarDay[][] {
    const first = new Date(Date.UTC(year, month, 1));
    const lead = (first.getUTCDay() + 6) % 7; // days before the 1st, counted from Monday
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells = Math.ceil((lead + days) / 7) * 7;
    const weeks: CalendarDay[][] = [];
    for (let i = 0; i < cells; i++) {
        const d = new Date(Date.UTC(year, month, 1 - lead + i));
        const cell = { key: dateKey(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), day: d.getUTCDate(), inMonth: d.getUTCMonth() === month };
        if (i % 7 === 0) weeks.push([]);
        weeks[weeks.length - 1].push(cell);
    }
    return weeks;
}

/** "december 2026" / "December 2026": the month and year as the interface language writes them. */
export function monthTitle(year: number, month: number, locale: string): string {
    return new Date(Date.UTC(year, month, 1)).toLocaleDateString(intlLocale(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The weekdays from Monday, short ("ma", "di" / "Mon", "Tue") and in full for a screen reader. */
export function weekdayNames(locale: string): Array<{ short: string; long: string }> {
    const tag = intlLocale(locale);
    // 2024-01-01 was a Monday.
    return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(Date.UTC(2024, 0, 1 + i));
        return {
            short: d.toLocaleDateString(tag, { weekday: 'short', timeZone: 'UTC' }).replace(/\.$/, ''),
            long: d.toLocaleDateString(tag, { weekday: 'long', timeZone: 'UTC' }),
        };
    });
}

/** A day in full for a screen reader: "vrijdag 4 december 2026". */
export function dayLabel(key: string, locale: string): string {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(intlLocale(locale), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
