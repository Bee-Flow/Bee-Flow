/**
 * Reading a text as a number, a date, a date and time, or yes/no, in SQL (Postgres): what a retype
 * step compiles to (retype.mts). Written for the way a Dutch export writes its values, and for the
 * English way beside it:
 *
 *   numbers  "1.234,56", "€ 1.234,-", "12,5%", "(250,00)", "250,00-", "1 234,56" with a comma as the
 *            decimal sign; "1,234.56", "$ 1,234.50" with a point. The step names the decimal sign
 *            once for the column. A percentage is read as its fraction ("21%" is 0.21); a value in
 *            brackets or with a minus sign before or after it is negative.
 *   dates    "31-12-2026", "31/12/2026", "31.12.2026" in the order the step names (day, month, year
 *            by default); "31 dec 2026", "3 mrt. 2026", "31-december-2026" with a month name in Dutch
 *            or English (always day first). A two-digit year is 2000-2069 below 70, else 1900-1999. A
 *            date and time may carry "14:30" or "14:30:05" after the date, read in the app's time zone
 *            (read as a date, a valid time after the day is left out).
 *   yes/no   ja, nee, yes, no, true, false, waar, onwaar, j, n, y, 1, 0, x.
 *
 * THE RULE FOR WHAT CANNOT BE READ. An empty text stays empty. A text that is not one of these forms
 * (a date of 31 February, "n.v.t.", "12-34") becomes empty: it never stops a refresh. How many
 * values a step could not read is counted (`unreadableSql`) and shown with the step, so a column is
 * never emptied unseen.
 *
 * Every pattern, month name and word is a bound value; the SQL text holds only the column (a name the
 * model gave, quoted by the caller) and fixed words. Each reading is one scalar subquery over the
 * value, so a pattern is matched once per value. LAYER: core/, pure.
 */

import type { SqlPart } from '../exprTree.mts';

export type DecimalSign = ',' | '.';
export type DateOrder = 'dmy' | 'mdy' | 'ymd';
export const DECIMAL_SIGNS: readonly DecimalSign[] = Object.freeze([',', '.']);
export const DATE_ORDERS: readonly DateOrder[] = Object.freeze(['dmy', 'mdy', 'ymd']);

/** Month names in Dutch and English, full and short, with the number of the month. */
export const MONTH_NAMES: Readonly<Record<string, number>> = Object.freeze({
    jan: 1, januari: 1, january: 1,
    feb: 2, februari: 2, february: 2,
    mrt: 3, mar: 3, maart: 3, march: 3,
    apr: 4, april: 4,
    mei: 5, may: 5,
    jun: 6, juni: 6, june: 6,
    jul: 7, juli: 7, july: 7,
    aug: 8, augustus: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    okt: 10, oct: 10, oktober: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
});

const TRUE_WORDS = ['ja', 'j', 'yes', 'y', 'true', 'waar', '1', 'x'];
const FALSE_WORDS = ['nee', 'n', 'no', 'false', 'onwaar', '0'];
const BOOL_WORDS: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries([...TRUE_WORDS.map((w) => [w, 'true']), ...FALSE_WORDS.map((w) => [w, 'false'])]));

/** The value as a trimmed, lower-case text (`column` is SQL the caller built from a quoted name). */
const textOf = (column: string): string => `lower(btrim(CAST(${column} AS text)))`;

/**
 * The pattern of a number with `decimal` as its decimal sign (Postgres regular expression, bound).
 * Groups: 1 "(", 2 and 3 a minus before, 4 the whole part, 5 the fraction (or "-"), 6 "%", 7 a minus after, 8 ")".
 */
function numberPattern(decimal: DecimalSign): string {
    const thousands = decimal === ',' ? "[. '  ]" : "[, '  ]";
    const sign = decimal === ',' ? ',' : '\\.';
    return `^(\\()?\\s*(-)?\\s*(?:€|eur|\\$|£|usd)?\\s*(-)?\\s*([0-9]{1,3}(?:${thousands}[0-9]{3})+|[0-9]+)(?:${sign}([0-9]+|-))?\\s*(%)?\\s*(-)?\\s*(\\))?$`;
}

/** The SQL of a text read as a number with `decimal` as its decimal sign; NULL when it is not one. */
export function numberSql(column: string, decimal: DecimalSign): SqlPart {
    const m = '"x"."m"';
    const negative = `(${m}[1] IS NOT NULL OR ${m}[2] IS NOT NULL OR ${m}[3] IS NOT NULL OR ${m}[7] IS NOT NULL)`;
    const digits = `regexp_replace(${m}[4], ?, '', 'g') || '.' || COALESCE(NULLIF(${m}[5], '-'), '0')`;
    const value = `(CASE WHEN ${negative} THEN -1 ELSE 1 END) * CAST(${digits} AS numeric) / (CASE WHEN ${m}[6] IS NULL THEN 1 ELSE 100 END)`;
    // Brackets come in pairs: "(250" is not a number.
    return {
        sql: `(SELECT CASE WHEN ${m} IS NULL OR ((${m}[1] IS NULL) <> (${m}[8] IS NULL)) THEN NULL ELSE ${value} END FROM (SELECT regexp_match(${textOf(column)}, ?) AS "m") AS "x")`,
        params: ['[^0-9]', numberPattern(decimal)],
    };
}

const TIME = '(?:[ t]+([0-9]{1,2})[:.]([0-9]{2})(?:[:.]([0-9]{2}))?)?';
/** A date in digits: three groups split by - / or a point, then an optional time (groups 4 to 6). */
const DIGITS_DATE = `^([0-9]{1,4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,4})${TIME}$`;
/** A date with a month name: day, name, year, then an optional time (groups 4 to 6). */
const NAMED_DATE = `^([0-9]{1,2})[ .-]*([a-z]+)\\.?[ .-]*([0-9]{2,4})${TIME}$`;

/** Where day, month and year stand in a date in digits, by order (1-based groups). */
const PLACES: Readonly<Record<DateOrder, { d: number; mo: number; y: number }>> = Object.freeze({
    dmy: { d: 1, mo: 2, y: 3 }, mdy: { d: 2, mo: 1, y: 3 }, ymd: { d: 3, mo: 2, y: 1 },
});

/** A year as written: four digits as they are, two digits in 2000-2069 or 1970-1999, anything else NULL. */
const yearOf = (t: string): string => `(CASE length(${t}) WHEN 4 THEN CAST(${t} AS integer) WHEN 2 THEN CAST(${t} AS integer) + (CASE WHEN CAST(${t} AS integer) < 70 THEN 2000 ELSE 1900 END) END)`;
const int = (t: string): string => `CAST(${t} AS integer)`;
const either = (digits: string, named: string): string => `(CASE WHEN "x"."n" IS NOT NULL THEN ${digits} WHEN "x"."w" IS NOT NULL THEN ${named} END)`;

/**
 * The SQL of a text read as a date (or, `withTime`, a date and time in the app's time zone); NULL
 * when it is not one. A day the month does not have is not a date: the date is built from the first
 * of the month plus the days, and kept only when it stays in that month.
 */
export function dateSql(column: string, order: DateOrder, withTime: boolean): SqlPart {
    const p = PLACES[order];
    const n = (i: number): string => `"x"."n"[${i}]`;
    const w = (i: number): string => `"x"."w"[${i}]`;
    const parts = [
        `${either(yearOf(n(p.y)), yearOf(w(3)))} AS "y"`,
        `${either(int(n(p.mo)), 'CAST(CAST(? AS jsonb) ->> "x"."w"[2] AS integer)')} AS "mo"`,
        `${either(int(n(p.d)), int(w(1)))} AS "d"`,
        `${either(`COALESCE(${int(n(4))}, 0)`, `COALESCE(${int(w(4))}, 0)`)} AS "h"`,
        `${either(`COALESCE(${int(n(5))}, 0)`, `COALESCE(${int(w(5))}, 0)`)} AS "mi"`,
        `${either(`COALESCE(${int(n(6))}, 0)`, `COALESCE(${int(w(6))}, 0)`)} AS "s"`,
    ];
    const day = 'make_date("v"."y", "v"."mo", 1) + ("v"."d" - 1)';
    // A time after a date is checked too; read as a date, the day is kept and the time left out.
    const time = '"v"."h" BETWEEN 0 AND 23 AND "v"."mi" BETWEEN 0 AND 59 AND "v"."s" BETWEEN 0 AND 59';
    const valid = `"v"."y" BETWEEN 1 AND 9999 AND "v"."mo" BETWEEN 1 AND 12 AND "v"."d" BETWEEN 1 AND 31 AND ${time}`;
    const value = withTime
        ? `CAST(CAST(${day} AS timestamp) + make_interval(hours => "v"."h", mins => "v"."mi", secs => "v"."s") AS timestamptz)`
        : day;
    // The inner CASE runs only when the outer one holds, so make_date never sees a month it refuses.
    const sql = `(SELECT CASE WHEN ${valid} THEN (CASE WHEN EXTRACT(MONTH FROM ${day}) = "v"."mo" THEN ${value} END) END`
        + ` FROM (SELECT ${parts.join(', ')} FROM (SELECT regexp_match(${textOf(column)}, ?) AS "n", regexp_match(${textOf(column)}, ?) AS "w") AS "x") AS "v")`;
    return { sql, params: [JSON.stringify(MONTH_NAMES), DIGITS_DATE, NAMED_DATE] };
}

/** The SQL of a text read as yes or no; NULL when it is neither. */
export function boolSql(column: string): SqlPart {
    return { sql: `CAST(CAST(? AS jsonb) ->> ${textOf(column)} AS boolean)`, params: [JSON.stringify(BOOL_WORDS)] };
}

/** Whether a value holds something to read (not NULL, not only spaces). */
export function filledSql(column: string): string {
    return `(${column} IS NOT NULL AND btrim(CAST(${column} AS text)) <> '')`;
}
