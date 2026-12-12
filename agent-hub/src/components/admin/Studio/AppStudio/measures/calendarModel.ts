/**
 * The app's calendar as the Models tab shows it: its zone, the month its fiscal year starts in,
 * the day its week starts on, its years and its date levels. Pure; the server reads the same
 * shape in core/dataEngine/measures/calendarTable.mts (calendarOf, dateHierarchies). The builder
 * sets it (app_set_calendar), and so does the person on the Models tab (the form below).
 */
import type { MeasureModel } from './measuresModel';

/** The defaults the server fills in for a calendar key that is not set (calendarTable.mts). */
const FIRST_YEAR = 1990;
const YEARS_AHEAD = 10;

export interface CalendarView {
    timeZone: string;
    fiscalYearStartMonth: number;
    weekStart: string;
    firstYear: number;
    lastYear: number;
    /** Per hierarchy its levels, coarse to fine: the calendar year, and the fiscal year when it does not start in January. */
    hierarchies: string[][];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isYear = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** The calendar of a model with the server's defaults filled in, or null when the app has none. */
export function calendarView(model: MeasureModel | null | undefined, now: Date = new Date()): CalendarView | null {
    const raw = model?.calendar;
    if (!isObject(raw) || typeof raw.timeZone !== 'string' || !raw.timeZone) return null;
    const month = typeof raw.fiscalYearStartMonth === 'number' && raw.fiscalYearStartMonth >= 1 && raw.fiscalYearStartMonth <= 12 ? raw.fiscalYearStartMonth : 1;
    const hierarchies = [['year', 'quarter', 'month', 'day']];
    if (month !== 1) hierarchies.push(['fiscalYear', 'fiscalQuarter', 'fiscalPeriod', 'day']);
    return {
        timeZone: raw.timeZone,
        fiscalYearStartMonth: month,
        weekStart: typeof raw.weekStart === 'string' && raw.weekStart ? raw.weekStart : 'monday',
        firstYear: isYear(raw.firstYear) ? raw.firstYear : FIRST_YEAR,
        lastYear: isYear(raw.lastYear) ? raw.lastYear : now.getUTCFullYear() + YEARS_AHEAD,
        hierarchies,
    };
}

/** A month (1-12) by its name in the reader's language. */
export function monthName(month: number, locale: string): string {
    return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 1)));
}

// 1 January 2024 was a Monday.
const WEEKDAY_DAY: Record<string, number> = { monday: 1, sunday: 7, saturday: 6 };

/** The day a week starts on, by its name in the reader's language. */
export function weekdayName(word: string, locale: string): string {
    const day = WEEKDAY_DAY[word];
    if (!day) return word;
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, day)));
}

// ---- the calendar changed by hand ---------------------------------------------------------------

/** The days a week can start on (server calendarTable.mts WEEK_STARTS). */
export const WEEK_STARTS = ['monday', 'sunday', 'saturday'] as const;

/** The calendar form: the years as typed (empty: the server's default). */
export interface CalendarDraft {
    timeZone: string;
    fiscalYearStartMonth: number;
    weekStart: string;
    firstYear: string;
    lastYear: string;
}

/** The zone the server counts an app's days in when its format names none (server stores/lib/appTimeZone.mts). */
const DEFAULT_APP_ZONE = 'Europe/Amsterdam';

/**
 * The zone the app counts its days in before it has a calendar: its format's (`definition.format.
 * timeZone`), else the server's default. A new calendar starts in it, as the builder's does
 * (app_set_calendar), so making one moves no day.
 */
export function appZone(definition: unknown): string {
    const format = isObject(definition) && isObject(definition.format) ? definition.format : null;
    return format && typeof format.timeZone === 'string' && format.timeZone ? format.timeZone : DEFAULT_APP_ZONE;
}

/** The form of the calendar as it is stored (the years as stored, not the defaults), or of a new one in `zone`. */
export function calendarDraftOf(model: MeasureModel | null | undefined, zone: string): CalendarDraft {
    const raw = isObject(model?.calendar) ? model.calendar : null;
    const view = calendarView(model);
    if (!raw || !view) return { timeZone: zone, fiscalYearStartMonth: 1, weekStart: 'monday', firstYear: '', lastYear: '' };
    return {
        timeZone: view.timeZone, fiscalYearStartMonth: view.fiscalYearStartMonth, weekStart: view.weekStart,
        firstYear: isYear(raw.firstYear) ? String(raw.firstYear) : '', lastYear: isYear(raw.lastYear) ? String(raw.lastYear) : '',
    };
}

const yearOf = (text: string): number | null => (/^\d{4}$/.test(text.trim()) ? Number(text.trim()) : null);

function isZone(zone: string): boolean {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone.trim() !== ''; } catch { return false; }
}

/** What the form lacks before it saves, as keys of the plain sentences the form shows. */
export function calendarProblems(d: CalendarDraft): Array<'zone' | 'year' | 'order'> {
    const out: Array<'zone' | 'year' | 'order'> = [];
    if (!isZone(d.timeZone)) out.push('zone');
    const [first, last] = [yearOf(d.firstYear), yearOf(d.lastYear)];
    if ((d.firstYear.trim() && first === null) || (d.lastYear.trim() && last === null)) out.push('year');
    else if (first !== null && last !== null && last < first) out.push('order');
    return out;
}

const FALLBACK_ZONES = [
    'UTC', 'Europe/Amsterdam', 'Europe/Brussels', 'Europe/Berlin', 'Europe/Paris', 'Europe/London', 'Europe/Madrid', 'Europe/Rome',
    'Europe/Lisbon', 'Europe/Dublin', 'Europe/Zurich', 'Europe/Stockholm', 'Europe/Warsaw', 'Europe/Athens', 'Europe/Helsinki', 'Europe/Istanbul',
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Toronto', 'America/Sao_Paulo',
    'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland',
];

/** The IANA zones to choose from (the browser's list, else a short one), with `current` kept even when it is not among them. */
export function timeZoneChoices(current: string): string[] {
    const zones = browserZones() ?? FALLBACK_ZONES;
    const kept = current.trim();
    return kept && !zones.includes(kept) ? [kept, ...zones] : zones;
}

/** The browser's own list of zones, or null where it has none. */
function browserZones(): string[] | null {
    if (typeof Intl.supportedValuesOf !== 'function') return null;
    const listed = Intl.supportedValuesOf('timeZone');
    if (!listed.length) return null;
    return listed.includes('UTC') ? listed : ['UTC', ...listed];
}

/** The calendar the form saves as: only what is set, the server fills in the rest. */
export function calendarFromDraft(d: CalendarDraft): Record<string, unknown> {
    const first = yearOf(d.firstYear);
    const last = yearOf(d.lastYear);
    return {
        timeZone: d.timeZone.trim(),
        ...(d.fiscalYearStartMonth !== 1 ? { fiscalYearStartMonth: d.fiscalYearStartMonth } : {}),
        ...(d.weekStart !== 'monday' ? { weekStart: d.weekStart } : {}),
        ...(first !== null ? { firstYear: first } : {}),
        ...(last !== null ? { lastYear: last } : {}),
    };
}

/** The model with this calendar, or without one (null). */
export function withCalendar<M extends MeasureModel>(model: M, calendar: Record<string, unknown> | null): M {
    const { calendar: _old, ...rest } = model;
    return (calendar ? { ...rest, calendar } : rest) as M;
}

/** The fiscal quarters of a year that starts in `startMonth`, each as its first and last month: the preview of the form. */
export function fiscalQuarters(startMonth: number, locale: string): Array<{ quarter: number; from: string; to: string }> {
    return [0, 1, 2, 3].map((q) => {
        const first = ((startMonth - 1 + q * 3) % 12) + 1;
        const last = ((first + 1) % 12) + 1;
        return { quarter: q + 1, from: monthName(first, locale), to: monthName(last, locale) };
    });
}
