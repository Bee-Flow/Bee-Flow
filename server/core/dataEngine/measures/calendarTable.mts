/**
 * The app's calendar: `model.calendar` and the table `_bf_calendar` built from it.
 *
 *   calendar  { timeZone, fiscalYearStartMonth?: 1-12 (1), weekStart?: monday|sunday|saturday (monday),
 *               firstYear?, lastYear? }
 *
 * `_bf_calendar` holds one row per day from 1 January of `firstYear` (1990) to 31 December of
 * `lastYear` (this year plus ten): the day, its ISO week, the start of its week from the chosen
 * start day, month, quarter, year, the fiscal year (named by the year it starts in), fiscal
 * quarter and fiscal period, and whether it is a working day (Monday to Friday). Each level has a
 * key column, the text a measure query groups by: day 2026-03-31, week 2026-W14, month 2026-03,
 * quarter 2026-Q1, year 2026, fiscal year FY2025, fiscal quarter FY2025-Q4, fiscal period
 * FY2025-P12. The plain levels have the same text a date bucket gives (dateBuckets.js).
 *
 * A week runs from the chosen start day (`week_start`) for seven days. Its key is the ISO week of
 * the Monday in it, so a week from Monday is the ISO week and keeps the date bucket's text, and a
 * week from Sunday or Saturday is named after the ISO week it mostly overlaps.
 *
 * The days are dates, so the table does not depend on the zone; a fact joins it on the day of
 * its date in the app's zone (`(col)::date` under the transaction's TimeZone, appTimeZone.mts).
 * The table is built by the data job `calendar` (appStudio/measureCalendar.mts) and lives in the
 * app's own schema. The job writes the settings it built from on the table (`calendarStamp`, as
 * the table's comment); a read whose model holds other settings waits for the next build instead
 * of grouping by the old table.
 *
 * Also here: the date hierarchies the calendar gives, relative ranges ("thisFiscalYear") as dates
 * for a given day, and the SQL of the start and end of a period around a date.
 */

import { measureLimit } from './measureLimits.mts';

export const CALENDAR_TABLE = '_bf_calendar';
export const WEEK_STARTS: readonly string[] = Object.freeze(['monday', 'sunday', 'saturday']);
export const CALENDAR_KEYS: readonly string[] = Object.freeze(['timeZone', 'fiscalYearStartMonth', 'weekStart', 'firstYear', 'lastYear']);
const FIRST_YEAR = 1990;
const YEARS_AHEAD = 10;

/** The levels a date splits by on the calendar: the plain ones (as date buckets, without hour) and the fiscal ones. */
export const CALENDAR_LEVELS: readonly string[] = Object.freeze(['day', 'week', 'month', 'quarter', 'year', 'fiscalPeriod', 'fiscalQuarter', 'fiscalYear']);
export const FISCAL_LEVELS: readonly string[] = Object.freeze(['fiscalPeriod', 'fiscalQuarter', 'fiscalYear']);

/** The key column of each level in `_bf_calendar`. */
const KEY_COLUMN: Readonly<Record<string, string>> = Object.freeze({
    day: 'day_key', week: 'week_key', month: 'month_key', quarter: 'quarter_key', year: 'year_key',
    fiscalPeriod: 'fiscal_period_key', fiscalQuarter: 'fiscal_quarter_key', fiscalYear: 'fiscal_year_key',
});

/** How fine a level is: a lower rank is finer. A fiscal period is a month, a fiscal quarter three. */
export const LEVEL_RANK: Readonly<Record<string, number>> = Object.freeze({
    hour: 0, day: 1, week: 2, month: 3, fiscalPeriod: 3, quarter: 4, fiscalQuarter: 4, year: 5, fiscalYear: 5,
});

export type Calendar = { timeZone: string; fiscalYearStartMonth: number; weekStart: string; firstYear: number; lastYear: number };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isYear = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 9999;

/** The calendar of a model with its defaults filled in, or null when the model has none. */
export function calendarOf(model: unknown, now: Date = new Date()): Calendar | null {
    const c = isObject(model) && isObject(model.calendar) ? model.calendar : null;
    if (!c || typeof c.timeZone !== 'string' || !c.timeZone) return null;
    const month = isMonth(c.fiscalYearStartMonth) ? c.fiscalYearStartMonth as number : 1;
    return {
        timeZone: c.timeZone,
        fiscalYearStartMonth: month,
        weekStart: WEEK_STARTS.includes(c.weekStart as string) ? c.weekStart as string : 'monday',
        firstYear: isYear(c.firstYear) ? c.firstYear : FIRST_YEAR,
        lastYear: isYear(c.lastYear) ? c.lastYear : now.getUTCFullYear() + YEARS_AHEAD,
    };
}

/** Why a calendar cannot be stored, as sentences (empty when it can). The zone is checked by the caller, which knows the runtime's zones. */
const isMonth = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 12;

function keyErrors(raw: Record<string, unknown>): string[] {
    const out: string[] = [];
    const extra = Object.keys(raw).filter((k) => !CALENDAR_KEYS.includes(k));
    if (extra.length) out.push(`calendar has unknown keys: ${extra.join(', ')}`);
    if (typeof raw.timeZone !== 'string' || !raw.timeZone) out.push('calendar.timeZone is the zone the app\'s days are counted in, such as "Europe/Amsterdam"');
    if (raw.fiscalYearStartMonth !== undefined && !isMonth(raw.fiscalYearStartMonth)) {
        out.push('calendar.fiscalYearStartMonth is the month the fiscal year starts in, 1 (January) to 12');
    }
    if (raw.weekStart !== undefined && !WEEK_STARTS.includes(raw.weekStart as string)) out.push(`calendar.weekStart is one of ${WEEK_STARTS.join(', ')}`);
    for (const key of ['firstYear', 'lastYear'] as const) {
        if (raw[key] !== undefined && !isYear(raw[key])) out.push(`calendar.${key} is a year such as 2020`);
    }
    return out;
}

export function calendarShapeErrors(raw: unknown, now: Date = new Date()): string[] {
    if (raw === undefined) return [];
    if (!isObject(raw)) return ['calendar is an object { timeZone, fiscalYearStartMonth?, weekStart?, firstYear?, lastYear? }'];
    const out = keyErrors(raw);
    const cal = calendarOf({ calendar: { ...raw, timeZone: 'UTC' } }, now);
    if (cal && cal.lastYear < cal.firstYear) out.push('calendar.lastYear comes before calendar.firstYear');
    const max = measureLimit('calendarYears');
    if (cal && cal.lastYear - cal.firstYear + 1 > max) {
        out.push(`the calendar spans ${cal.lastYear - cal.firstYear + 1} years; a calendar spans at most ${max} (STUDIO_MEASURE_CALENDAR_MAX_YEARS on this installation)`);
    }
    return out;
}

/** The key column of a level, or null for a level the calendar has no column for (hour). */
export function levelKeyColumn(level: string): string | null {
    return Object.hasOwn(KEY_COLUMN, level) ? KEY_COLUMN[level] : null;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** The weekday a week starts on, as ISO day of week (Monday 1 … Sunday 7). */
export function weekStartDow(weekStart: string | null | undefined): number {
    return weekStart === 'sunday' ? 7 : weekStart === 'saturday' ? 6 : 1;
}

/**
 * The settings `_bf_calendar` is built from, as one text: the fiscal month, the week's start day
 * and the years (`auto` for a last year that follows the clock, so a new year does not make every
 * table stale). The zone is not in it: the table holds dates, the same in every zone. Null for a
 * model without a calendar.
 */
export function calendarStamp(model: unknown, now: Date = new Date()): string | null {
    const cal = calendarOf(model, now);
    if (!cal) return null;
    const raw = (model as { calendar: Record<string, unknown> }).calendar;
    const last = isYear(raw.lastYear) ? String(raw.lastYear) : 'auto';
    return `calendar:v1;fy=${cal.fiscalYearStartMonth};week=${weekStartDow(cal.weekStart)};years=${cal.firstYear}-${last}`;
}

/**
 * The statements that (re)build `_bf_calendar` in the current schema, in one transaction: the
 * old table goes and the new one is filled from generate_series, and `stamp` (calendarStamp)
 * becomes the table's comment. Every number in them is an integer the calendar was checked for.
 */
export function calendarBuildStatements(cal: Calendar, stamp: string | null = null): string[] {
    const m = cal.fiscalYearStartMonth;
    const shift = m - 1;
    const startDow = weekStartDow(cal.weekStart);
    // Days from the week's start to the Monday in it: the week is named after that Monday's ISO week.
    const toMonday = (8 - startDow) % 7;
    const from = `${cal.firstYear}-01-01`;
    const to = `${cal.lastYear}-12-31`;
    // The fiscal year of a day is the calendar year in which its fiscal year started.
    const fy = shift === 0 ? 'EXTRACT(YEAR FROM d)::int' : `(EXTRACT(YEAR FROM d)::int - CASE WHEN EXTRACT(MONTH FROM d)::int < ${m} THEN 1 ELSE 0 END)`;
    const fp = `(((EXTRACT(MONTH FROM d)::int - ${m} + 12) % 12) + 1)`;
    const statements = [
        `DROP TABLE IF EXISTS "${CALENDAR_TABLE}"`,
        `CREATE TABLE "${CALENDAR_TABLE}" (
            "date" date PRIMARY KEY, "year" int NOT NULL, "quarter" int NOT NULL, "month" int NOT NULL, "day" int NOT NULL,
            "day_of_week" int NOT NULL, "iso_year" int NOT NULL, "iso_week" int NOT NULL, "week_start" date NOT NULL,
            "fiscal_year" int NOT NULL, "fiscal_quarter" int NOT NULL, "fiscal_period" int NOT NULL, "workday" boolean NOT NULL,
            "day_key" text NOT NULL, "week_key" text NOT NULL, "month_key" text NOT NULL, "quarter_key" text NOT NULL, "year_key" text NOT NULL,
            "fiscal_year_key" text NOT NULL, "fiscal_quarter_key" text NOT NULL, "fiscal_period_key" text NOT NULL)`,
        `INSERT INTO "${CALENDAR_TABLE}"
         SELECT d, EXTRACT(YEAR FROM d)::int, EXTRACT(QUARTER FROM d)::int, EXTRACT(MONTH FROM d)::int, EXTRACT(DAY FROM d)::int,
                EXTRACT(ISODOW FROM d)::int, EXTRACT(ISOYEAR FROM d)::int, EXTRACT(WEEK FROM d)::int,
                ws, fy, ((fp - 1) / 3) + 1, fp, EXTRACT(ISODOW FROM d)::int < 6,
                to_char(d, 'YYYY-MM-DD'), to_char(ws + ${toMonday}, 'IYYY-"W"IW'), to_char(d, 'YYYY-MM'), to_char(d, 'YYYY-"Q"Q'), to_char(d, 'YYYY'),
                'FY' || fy, 'FY' || fy || '-Q' || (((fp - 1) / 3) + 1), 'FY' || fy || '-P' || lpad(fp::text, 2, '0')
           FROM (SELECT d, ${fy} AS fy, ${fp} AS fp, (d - ((EXTRACT(ISODOW FROM d)::int - ${startDow} + 7) % 7))::date AS ws
                   FROM (SELECT g::date AS d FROM generate_series(DATE '${from}', DATE '${to}', interval '1 day') AS g) AS days) AS s`,
    ];
    if (stamp !== null) {
        // The stamp is made of digits, letters and `:;=-` (calendarStamp); anything else is not written.
        if (!/^[A-Za-z0-9:;=-]+$/.test(stamp)) throw new Error('calendar stamp has characters a stamp never has');
        statements.push(`COMMENT ON TABLE "${CALENDAR_TABLE}" IS '${stamp}'`);
    }
    return statements;
}

/** The statement that reads the stamp of `_bf_calendar` in the current schema: no row when there is no table. */
export const CALENDAR_STAMP_SQL = 'SELECT obj_description(c.oid, \'pg_class\') AS "stamp" FROM pg_catalog.pg_class c '
    + `WHERE c.relname = '${CALENDAR_TABLE}' AND c.relkind = 'r' AND c.relnamespace = (SELECT n.oid FROM pg_catalog.pg_namespace n WHERE n.nspname = current_schema())`;

/** The date hierarchies the calendar gives: calendar (year → quarter → month → day) and fiscal. */
export function dateHierarchies(model: unknown): { key: string; levels: string[] }[] {
    const cal = calendarOf(model);
    if (!cal) return [];
    const out = [{ key: 'calendar', levels: ['year', 'quarter', 'month', 'day'] }];
    if (cal.fiscalYearStartMonth !== 1) out.push({ key: 'fiscal', levels: ['fiscalYear', 'fiscalQuarter', 'fiscalPeriod', 'day'] });
    return out;
}

// ── Days in JavaScript: relative ranges ─────────────────────────────────────

/** The day it is in `zone` at `now`, as YYYY-MM-DD (UTC for an unknown zone). */
export function todayIn(zone: string | null | undefined, now: Date = new Date()): string {
    let tz = 'UTC';
    if (typeof zone === 'string' && zone) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); tz = zone; } catch { tz = 'UTC'; }
    }
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
}

type Ymd = { y: number; m: number; d: number };
const ymd = (s: string): Ymd => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) });
const fmt = (y: number, m: number, d: number): string => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return `${String(t.getUTCFullYear()).padStart(4, '0')}-${two(t.getUTCMonth() + 1)}-${two(t.getUTCDate())}`;
};
const monthEnd = (y: number, m: number): string => fmt(y, m + 1, 0);
const addDays = (s: string, n: number): string => { const p = ymd(s); return fmt(p.y, p.m, p.d + n); };

/** True for a date written YYYY-MM-DD that is a real day. */
export function isDay(v: unknown): v is string {
    if (typeof v !== 'string' || v.length !== 10 || v[4] !== '-' || v[7] !== '-') return false;
    for (let i = 0; i < 10; i += 1) if (i !== 4 && i !== 7 && (v[i] < '0' || v[i] > '9')) return false;
    const p = ymd(v);
    return fmt(p.y, p.m, p.d) === v;
}

export const RELATIVE_RANGES: readonly string[] = Object.freeze([
    'today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'thisQuarter', 'lastQuarter', 'thisYear', 'lastYear',
    'thisFiscalQuarter', 'lastFiscalQuarter', 'thisFiscalYear', 'lastFiscalYear', 'last7Days', 'last30Days', 'last12Months',
]);

/** A range of days with the level one period of it is (for "the previous period" of a range). */
export type DayRange = { from: string; to: string; level: string | null };

/** The first month of the fiscal year a month falls in, as { y, m }. */
function fiscalStart(y: number, m: number, start: number): { y: number; m: number } {
    return m >= start ? { y, m: start } : { y: y - 1, m: start };
}

/** A relative range as days, for `today` and the calendar (fiscal ranges). */
type DayCtx = { today: string; t: Ymd; q: number; fs: { y: number; m: number }; fqm: number; dow: number };
const months = (y: number, from: number, to: number, level: string | null): DayRange => ({ from: fmt(y, from, 1), to: monthEnd(y, to), level });
const RANGE_OF: Readonly<Record<string, (c: DayCtx) => DayRange>> = Object.freeze({
    today: (c) => ({ from: c.today, to: c.today, level: 'day' }),
    yesterday: (c) => ({ from: addDays(c.today, -1), to: addDays(c.today, -1), level: 'day' }),
    thisWeek: (c) => ({ from: addDays(c.today, -c.dow), to: addDays(c.today, 6 - c.dow), level: 'week' }),
    lastWeek: (c) => ({ from: addDays(c.today, -c.dow - 7), to: addDays(c.today, -c.dow - 1), level: 'week' }),
    thisMonth: (c) => months(c.t.y, c.t.m, c.t.m, 'month'),
    lastMonth: (c) => months(c.t.y, c.t.m - 1, c.t.m - 1, 'month'),
    thisQuarter: (c) => months(c.t.y, c.q, c.q + 2, 'quarter'),
    lastQuarter: (c) => months(c.t.y, c.q - 3, c.q - 1, 'quarter'),
    thisYear: (c) => months(c.t.y, 1, 12, 'year'),
    lastYear: (c) => months(c.t.y - 1, 1, 12, 'year'),
    thisFiscalQuarter: (c) => months(c.fs.y, c.fqm, c.fqm + 2, 'fiscalQuarter'),
    lastFiscalQuarter: (c) => months(c.fs.y, c.fqm - 3, c.fqm - 1, 'fiscalQuarter'),
    thisFiscalYear: (c) => months(c.fs.y, c.fs.m, c.fs.m + 11, 'fiscalYear'),
    lastFiscalYear: (c) => months(c.fs.y - 1, c.fs.m, c.fs.m + 11, 'fiscalYear'),
    last7Days: (c) => ({ from: addDays(c.today, -6), to: c.today, level: null }),
    last30Days: (c) => ({ from: addDays(c.today, -29), to: c.today, level: null }),
    last12Months: (c) => months(c.t.y, c.t.m - 11, c.t.m, null),
});

/** A relative range as days, for `today` and the calendar (fiscal ranges, the week's start day). */
export function relativeRange(name: string, today: string, fiscalYearStartMonth = 1, weekStart = 'monday'): DayRange | null {
    if (!Object.hasOwn(RANGE_OF, name)) return null;
    const t = ymd(today);
    const fs = fiscalStart(t.y, t.m, fiscalYearStartMonth);
    const isoDow = ((new Date(Date.UTC(t.y, t.m - 1, t.d)).getUTCDay() + 6) % 7) + 1; // Monday 1 … Sunday 7
    return RANGE_OF[name]({
        today, t, fs,
        q: Math.floor((t.m - 1) / 3) * 3 + 1,
        // The first month of the fiscal quarter, counted from the fiscal year's first month (fmt rolls over the year).
        fqm: fs.m + Math.floor(((t.m - fs.m + 12) % 12) / 3) * 3,
        dow: (isoDow - weekStartDow(weekStart) + 7) % 7, // days since the week started
    });
}

// ── Days in SQL: the start and end of a period around a date ────────────────

/** `x` as a date expression shifted by `n` (negative: back) of a level. */
export function shiftSql(x: string, level: string, n: number): string {
    if (n === 0) return x;
    const sign = n < 0 ? '-' : '+';
    const k = Math.abs(n);
    switch (level) {
        case 'day': return `(${x} ${sign} ${k})`;
        case 'week': return `(${x} ${sign} ${7 * k})`;
        case 'month': case 'fiscalPeriod': return `(${x} ${sign} interval '${k} month')::date`;
        case 'quarter': case 'fiscalQuarter': return `(${x} ${sign} interval '${3 * k} month')::date`;
        case 'year': case 'fiscalYear': return `(${x} ${sign} interval '${k} year')::date`;
        default: throw new Error(`unknown level ${level}`);
    }
}

/** The fiscal year's (or quarter's) start on or before `x`, for a fiscal year starting in month `m`. */
function fiscalTrunc(x: string, unit: 'year' | 'quarter', m: number): string {
    if (m === 1) return `date_trunc('${unit}', ${x})::date`;
    return `(date_trunc('${unit}', ${x} - interval '${m - 1} month') + interval '${m - 1} month')::date`;
}

/** The calendar settings the SQL of a period needs. */
export type PeriodCalendar = { fiscalYearStartMonth: number; weekStart?: string | null };

/** The first day of the week that holds `x`, for a week from `weekStart`. */
function weekStartSql(x: string, weekStart: string | null | undefined): string {
    const dow = weekStartDow(weekStart);
    if (dow === 1) return `date_trunc('week', ${x})::date`;
    return `((${x})::date - ((EXTRACT(ISODOW FROM ${x})::int - ${dow} + 7) % 7))`;
}

/** The first day of the period of `level` that holds `x`. */
export function periodStartSql(x: string, level: string, cal: PeriodCalendar): string {
    switch (level) {
        case 'day': return x;
        case 'week': return weekStartSql(x, cal.weekStart);
        case 'month': case 'fiscalPeriod': return `date_trunc('month', ${x})::date`;
        case 'quarter': return `date_trunc('quarter', ${x})::date`;
        case 'year': return `date_trunc('year', ${x})::date`;
        case 'fiscalQuarter': return fiscalTrunc(x, 'quarter', cal.fiscalYearStartMonth);
        case 'fiscalYear': return fiscalTrunc(x, 'year', cal.fiscalYearStartMonth);
        default: throw new Error(`unknown level ${level}`);
    }
}

/** The last day of the period of `level` that holds `x`. */
export function periodEndSql(x: string, level: string, cal: PeriodCalendar): string {
    if (level === 'day') return x;
    if (level === 'week') return `(${weekStartSql(x, cal.weekStart)} + 6)`;
    const start = periodStartSql(x, level, cal);
    return `(${shiftSql(start, level, 1)} - 1)`;
}
