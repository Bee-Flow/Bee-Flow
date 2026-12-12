/**
 * The labels of a chart's category axis when its categories are periods: a split by month or by
 * day answers keys such as "2026-10" and "2026-10-14", which the axis used to print as they came.
 * A period key reads as the reader writes it, in the reader's language ("okt 2026", "14 okt
 * 2026"). A quarter ("2026-Q4") reads as its months ("okt – dec 2026"), an ISO week ("2026-W41")
 * as the word the screen passes ("Week 41"). When every period on the axis is in one year, only
 * the first label carries the year, so more labels fit ("okt 2026", "nov", "dec"). Anything that
 * is not a period key is left as it is, and so is an axis that mixes periods with other words.
 */

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/;
const QUARTER = /^(\d{4})-Q([1-4])$/;
const WEEK = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;

type Period = { kind: 'month' | 'day' | 'quarter' | 'week'; year: number; month: number; day: number; week?: number };

/** How a week is named in the reader's language: its number, with the year when `year` is set. */
export type WeekWord = (week: number, year: number | null) => string;
const englishWeek: WeekWord = (week, year) => (year === null ? `Week ${week}` : `Week ${week}, ${year}`);

function periodOf(value: unknown): Period | null {
    if (typeof value !== 'string') return null;
    const m = MONTH.exec(value);
    if (m) return { kind: 'month', year: Number(m[1]), month: Number(m[2]), day: 1 };
    const d = DAY.exec(value);
    if (d) return { kind: 'day', year: Number(d[1]), month: Number(d[2]), day: Number(d[3]) };
    const q = QUARTER.exec(value);
    if (q) return { kind: 'quarter', year: Number(q[1]), month: Number(q[2]) * 3 - 2, day: 1 };
    const w = WEEK.exec(value);
    if (w) return { kind: 'week', year: Number(w[1]), month: 1, day: 1, week: Number(w[2]) };
    return null;
}

function dateFormat(locale: string | undefined, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    try { return new Intl.DateTimeFormat(locale, opts); } catch { return new Intl.DateTimeFormat(undefined, opts); }
}

/** A quarter as its first and last month: "okt – dec 2026". */
function quarterText(p: Period, locale: string | undefined, withYear: boolean): string {
    const f = dateFormat(locale, { month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
    return f.formatRange(new Date(Date.UTC(p.year, p.month - 1, 1)), new Date(Date.UTC(p.year, p.month + 1, 1)));
}

function format(p: Period, locale: string | undefined, withYear: boolean, week: WeekWord): string {
    if (p.kind === 'quarter') return quarterText(p, locale, withYear);
    if (p.kind === 'week') return week(p.week ?? 0, withYear ? p.year : null);
    const opts: Intl.DateTimeFormatOptions = p.kind === 'month'
        ? { month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }
        : { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' };
    return dateFormat(locale, opts).format(new Date(Date.UTC(p.year, p.month - 1, p.day)));
}

/** The periods of `values`, or null when one of them is no period key. */
function allPeriods(values: readonly unknown[]): Period[] | null {
    const periods = values.map(periodOf);
    return periods.length > 0 && periods.every((p) => p !== null) ? periods as Period[] : null;
}

/**
 * A label function for the categories `values` in `locale`. `first` is the first category on the
 * axis: it keeps the year when every period is in one year.
 */
export function periodLabeler(values: readonly unknown[], locale: string | undefined, week: WeekWord = englishWeek): (value: unknown) => string {
    const periods = allPeriods(values);
    const oneYear = !!periods && new Set(periods.map((p) => p.year)).size === 1;
    const first = periods ? values[0] : undefined;
    return (value: unknown) => {
        const p = periods ? periodOf(value) : null;
        if (!p) return value == null ? '' : String(value);
        return format(p, locale, !oneYear || value === first, week);
    };
}

/**
 * The props of a category axis over `values`: period keys read in `locale`, and every label that
 * fits, the first and the last always (the chart's default skipped labels it had room for).
 */
export function periodAxis(label: (value: unknown) => string): { tickFormatter: (value: unknown) => string; interval: 'preserveStartEnd'; minTickGap: number } {
    return { tickFormatter: label, interval: 'preserveStartEnd', minTickGap: 4 };
}

/**
 * The full label of a category, with its year, for a tooltip: by the same rule as the axis, so a
 * lone period key among words stays as the axis shows it.
 */
/** The full label of one period key on its own (a row of a list), with its year. */
export const periodTitle = (value: unknown, locale: string | undefined): string => periodTitler([value], locale)(value);

export function periodTitler(values: readonly unknown[], locale: string | undefined, week: WeekWord = englishWeek): (value: unknown) => string {
    const all = !!allPeriods(values);
    return (value: unknown) => {
        const p = all ? periodOf(value) : null;
        return p ? format(p, locale, true, week) : (value == null ? '' : String(value));
    };
}
