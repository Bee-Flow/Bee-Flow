// @typecheck strict
/**
 * Strict date reading and timezone-aware fields for the datetime step.
 *
 * Why not `new Date(string)`: it rolls an impossible calendar date over
 * ("2026-02-30" becomes 2026-03-02) and reads a zone-less string in the SERVER's
 * timezone, which is invisible on a UTC container and wrong anywhere else. ISO
 * shaped strings are therefore read here, field by field, and a date that does
 * not exist is refused. Any other string still goes to `new Date` as before.
 */

const { formatterFor, partsInZone, wallToInstant, daysInMonth } = require('../../utils/wallClock');

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

/** Values of the step's `epochUnit`. */
const EPOCH_UNITS = new Set(['auto', 'seconds', 'ms']);

/**
 * Epoch values below this are seconds (1e11 s is year 5138; 1e11 ms is 1973).
 * Consequence: a NEGATIVE millisecond epoch between 1966 and 1970 also reads as
 * seconds under `epochUnit: auto`; set `epochUnit: ms` for such dates.
 */
const EPOCH_SECONDS_BELOW = 1e11;

/** @param {unknown} tz @returns {string} the IANA name to use ('UTC' when none is set) */
function resolveTimezone(tz) {
    if (tz == null || (typeof tz === 'string' && !tz.trim())) return 'UTC';
    if (typeof tz !== 'string') throw timezoneError(tz);
    const name = tz.trim();
    if (name.toUpperCase() === 'UTC') return 'UTC';
    try {
        formatterFor(name);
    } catch {
        throw timezoneError(name);
    }
    return name;
}

/** @param {unknown} tz */
function timezoneError(tz) {
    const err = new Error(`datetime: unknown timezone "${String(tz)}"; use an IANA name such as Europe/Amsterdam or UTC`);
    /** @type {Error & { errorClass?: string }} */ (err).errorClass = 'datetime_timezone_invalid';
    return err;
}

/**
 * Detect a date or datetime prefix before allowing the legacy Date fallback.
 * @param {string} s
 */
function looksLikeIso(s) {
    const date = ISO_DATE_PREFIX_RE.exec(s);
    if (!date) return false;
    const suffix = s.slice(date[0].length);
    if (!suffix || 'TtZz+-'.includes(suffix[0])) return true;
    const trimmed = suffix.trimStart();
    return trimmed !== suffix && trimmed[0] >= '0' && trimmed[0] <= '9';
}

/**
 * Read an ISO-shaped string. Returns a Date, null for an impossible date, and
 * undefined when the string is not ISO shaped (the caller falls back).
 * @param {string} s @param {string} tz
 * @returns {Date | null | undefined}
 */
function parseIsoStrict(s, tz) {
    const m = ISO_RE.exec(s);
    if (!m) return looksLikeIso(s) ? null : undefined;
    const y = +m[1]; const mo = +m[2]; const d = +m[3];
    const h = m[4] ? +m[4] : 0; const mi = m[5] ? +m[5] : 0; const sec = m[6] ? +m[6] : 0;
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    if (h > 23 || mi > 59 || sec > 59) return null;
    const msPart = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec, msPart);
    const zone = m[8];
    /** @type {number} */
    let epoch;
    if (!zone) epoch = wallToInstant(wall, tz);
    else if (zone.toUpperCase() === 'Z') epoch = wall;
    else {
        const digits = zone.slice(1).replace(':', '');
        const offsetHours = Number(digits.slice(0, 2));
        const offsetMinutes = Number(digits.slice(2));
        if (offsetHours > 23 || offsetMinutes > 59) return null;
        const offMin = offsetHours * 60 + offsetMinutes;
        epoch = wall - (zone[0] === '-' ? -1 : 1) * offMin * 60000;
    }
    const out = new Date(epoch);
    return Number.isNaN(out.getTime()) ? null : out;
}

/**
 * Any datetime input to a Date, or null when it cannot be read.
 * @param {unknown} v
 * @param {{ tz: string, epochUnit?: string }} opts epochUnit: 'auto' (default), 'seconds' or 'ms'
 */
function toDateStrict(v, { tz, epochUnit }) {
    if (v == null) return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) return null;
        const seconds = epochUnit === 'seconds' || ((epochUnit == null || epochUnit === 'auto') && Math.abs(v) < EPOCH_SECONDS_BELOW);
        const d = new Date(seconds ? v * 1000 : v);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof v === 'string') {
        const s = v.trim();
        const iso = parseIsoStrict(s, tz);
        if (iso !== undefined) return iso;
        const d = new Date(s);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    return null;
}

/**
 * Add whole days keeping the wall-clock time in `tz` (a day across a DST change
 * is 23 or 25 hours long).
 * @param {Date} date @param {number} days @param {string} tz
 */
function addWallDays(date, days, tz) {
    const wholeDays = Math.trunc(days);
    const elapsed = (days - wholeDays) * 86_400_000;
    if (wholeDays === 0) return new Date(date.getTime() + elapsed);
    const p = partsInZone(date, tz);
    const wall = Date.UTC(p.year, p.month - 1, p.day + wholeDays, p.hour, p.minute, p.second, date.getUTCMilliseconds());
    const whole = wallToInstant(wall, tz);
    // Fractional days: the remainder is plain elapsed time.
    return new Date(whole + elapsed);
}

module.exports = { resolveTimezone, partsInZone, toDateStrict, addWallDays, EPOCH_UNITS, EPOCH_SECONDS_BELOW };
