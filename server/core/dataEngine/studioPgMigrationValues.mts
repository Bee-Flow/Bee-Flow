/**
 * Moving an App Studio app from SQLite to Postgres: one stored value on its way from a SQLite
 * row to a typed Postgres column (studioPgMigration.mts is the whole move).
 *
 * SQLite stores whatever it is given in any column; Postgres refuses a value that does not fit
 * the column type, and one refused value would otherwise cost the whole app its move. So every
 * value is brought to the type of its field here, and a value that cannot be is stored as NULL
 * and reported (by table, row and column, never the value itself):
 *
 *   bool               1/0, '1'/'0', 'true'/'false' and real booleans; anything else is reported
 *   number             '' is empty; text that is not a number is reported; a whole-number field
 *                      takes a fraction rounded, reported
 *   date               'YYYY-MM-DD' of a real calendar day (a timestamp gives its day); '' is empty
 *   datetime           an ISO timestamp of a real moment; '' is empty
 *   everything else    text as it is; a NUL character (which Postgres text cannot hold) is taken
 *                      out and reported; bytes are reported
 */

export type ValueField = { key: string; type?: string; subtype?: string; computed?: { type?: string } | null };
export type Problem = { column: string; reason: string };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?)?\s?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i;

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** A day that exists in the calendar Postgres keeps (no year 0, no 30 February). */
function isCalendarDay(year: number, month: number, day: number): boolean {
    if (year < 1 || month < 1 || month > 12 || day < 1) return false;
    if (month === 2 && day === 29) return isLeapYear(year);
    return day <= DAYS_IN_MONTH[month - 1];
}

/** 'YYYY-MM-DD' of a real day, or null. */
function dayOf(text: string): string | null {
    const m = DATE_RE.exec(text);
    if (!m) return null;
    return isCalendarDay(Number(m[1]), Number(m[2]), Number(m[3])) ? text : null;
}

/** An ISO timestamp of a real moment (as it was written), or null. */
function momentOf(text: string): string | null {
    const m = DATETIME_RE.exec(text);
    if (!m || !isCalendarDay(Number(m[1]), Number(m[2]), Number(m[3]))) return null;
    const inRange = Number(m[4] ?? 0) <= 23 && Number(m[5] ?? 0) <= 59 && Number(m[6] ?? 0) <= 59;
    return inRange ? text : null;
}

function report(problems: Problem[], field: ValueField, reason: string): null {
    problems.push({ column: field.key, reason });
    return null;
}

function toBool(value: unknown, field: ValueField, problems: Problem[]): boolean | null {
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === '1' || value === 'true') return true;
    if (value === 0 || value === '0' || value === 'false') return false;
    if (value === '') return null;
    return report(problems, field, 'not a yes/no value, stored as empty');
}

function toNumber(value: unknown, field: ValueField, whole: boolean, problems: Problem[]): number | null {
    if (typeof value === 'string' && value.trim() === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    if (typeof value === 'object' || !Number.isFinite(n)) return report(problems, field, 'not a number, stored as empty');
    if (whole && !Number.isInteger(n)) {
        problems.push({ column: field.key, reason: 'a fraction in a whole-number field, rounded' });
        return Math.round(n);
    }
    return n;
}

function toDate(value: unknown, field: ValueField, problems: Problem[]): string | null {
    if (value === '') return null;
    const text = typeof value === 'string' ? value.trim() : '';
    const day = dayOf(text) || (momentOf(text) ? dayOf(text.slice(0, 10)) : null);
    return day || report(problems, field, 'not a date, stored as empty');
}

function toDatetime(value: unknown, field: ValueField, problems: Problem[]): string | null {
    if (value === '') return null;
    const text = typeof value === 'string' ? value.trim() : '';
    return momentOf(text) || report(problems, field, 'not a date and time, stored as empty');
}

function toText(value: unknown, field: ValueField, problems: Problem[]): unknown {
    if (typeof value === 'string') {
        if (!value.includes('\u0000')) return value;
        problems.push({ column: field.key, reason: 'a NUL character was taken out of the text' });
        return value.split('\u0000').join('');
    }
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    return report(problems, field, 'not text, stored as empty');
}

/** Is the column of this field a whole number in Postgres (BIGINT)? */
function isWholeNumber(field: ValueField): boolean {
    if (field.type === 'autonumber') return true;
    return field.type === 'number' && field.subtype === 'integer';
}

/**
 * One SQLite value as the Postgres column of `field` takes it. A value that does not fit is
 * NULL (or repaired) with an entry in `problems`. A field without a type (a system text column)
 * is text.
 */
export function coerceForPg(value: unknown, field: ValueField | undefined | null, problems: Problem[]): unknown {
    if (value === null || value === undefined) return null;
    const f = field || { key: '' };
    switch (f.type) {
        case 'bool': return toBool(value, f, problems);
        case 'number':
        case 'autonumber': return toNumber(value, f, isWholeNumber(f), problems);
        case 'date': return toDate(value, f, problems);
        case 'datetime': return toDatetime(value, f, problems);
        // A relation without a value is NULL, never '': the foreign key would look for a row ''.
        case 'relation': return value === '' ? null : toText(value, f, problems);
        default: return toText(value, f, problems);
    }
}

/** The five columns every table has, as fields: the two timestamps are TIMESTAMPTZ in Postgres. */
export const SYSTEM_FIELDS: readonly ValueField[] = Object.freeze([
    { key: 'id' },
    { key: 'created_at', type: 'datetime' },
    { key: 'updated_at', type: 'datetime' },
    { key: 'created_by' },
    { key: 'org_id' },
]);
