// @typecheck strict
/**
 * The wall clock of a time zone: what it reads at an instant, and the instant at which it reads something. Shared by
 * the datetime step (core/automationRunner/dateTimeTz.js) and the moments of Cowork items (stores/coworkNextRun.mts).
 */

'use strict';

const formatters = new Map();

/** @param {string} tz */
function formatterFor(tz) {
    let f = formatters.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: 'numeric', second: 'numeric',
        });
        formatters.set(tz, f);
    }
    return f;
}

/**
 * Calendar fields of an instant on the wall clock of `tz`.
 * @param {Date} date @param {string} tz
 */
function partsInZone(date, tz) {
    /** @type {number} */
    let y; let /** @type {number} */ mo; let /** @type {number} */ d; let /** @type {number} */ h; let /** @type {number} */ mi; let /** @type {number} */ s;
    if (tz === 'UTC') {
        y = date.getUTCFullYear(); mo = date.getUTCMonth() + 1; d = date.getUTCDate();
        h = date.getUTCHours(); mi = date.getUTCMinutes(); s = date.getUTCSeconds();
    } else {
        /** @type {Record<string, number>} */
        const p = {};
        for (const part of formatterFor(tz).formatToParts(date)) {
            if (part.type !== 'literal') p[part.type] = Number(part.value);
        }
        ({ year: y, month: mo, day: d, hour: h, minute: mi, second: s } = p);
    }
    return { year: y, month: mo, day: d, hour: h, minute: mi, second: s, dayOfWeek: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
}

/**
 * Offset of `tz` from UTC at an instant, in ms (whole seconds).
 * @param {number} ms
 * @param {string} tz
 */
function offsetAt(ms, tz) {
    const p = partsInZone(new Date(ms), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant at which the wall clock of `tz` reads the given fields. In the
 * hour that does not exist (spring forward) this lands one hour later, in the
 * hour that happens twice (fall back) on the first occurrence.
 * @param {number} wallMs the fields as if they were UTC
 * @param {string} tz
 */
function wallToInstant(wallMs, tz) {
    if (tz === 'UTC') return wallMs;
    // The offsets in force a day before and after; a candidate instant counts
    // when the zone really has that offset there. Two valid ones means the hour
    // happens twice: take the first. None means the hour was skipped: use the
    // offset from before the change, which lands one hour later.
    const before = offsetAt(wallMs - 86_400_000, tz);
    const after = offsetAt(wallMs + 86_400_000, tz);
    const valid = [before, after].map((o) => wallMs - o).filter((t) => offsetAt(t, tz) === wallMs - t);
    return valid.length ? Math.min(...valid) : wallMs - before;
}

/** @param {number} y @param {number} m 1-12 */
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

module.exports = { formatterFor, partsInZone, wallToInstant, daysInMonth };
