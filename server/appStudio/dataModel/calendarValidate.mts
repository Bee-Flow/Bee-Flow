/**
 * `model.calendar` at save time: its shape (core/dataEngine/measures/calendarTable.mts), its zone,
 * its canonical form, and what a save changes about it.
 *
 *   calendar  { timeZone, fiscalYearStartMonth?, weekStart?, firstYear?, lastYear? }
 *
 * The zone is the one the app's days are counted in (stores/lib/appTimeZone.mts reads it first).
 * A new calendar takes the zone of the app's format (app_set_calendar, the Calendar panel); a
 * change of zone moves days, so it is a save that asks for a confirmation and rebuilds the
 * calendar and what is built from dates (measureCalendar.mts).
 */

import { calendarShapeErrors, CALENDAR_KEYS } from '../../core/dataEngine/measures/calendarTable.mts';
import { isTimeZone } from '../../stores/lib/appTimeZone.mts';

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The errors of `model.calendar`; empty for a model without one. */
export function calendarErrors(model: unknown, now: Date = new Date()): string[] {
    if (!isObject(model) || model.calendar === undefined) return [];
    const out = calendarShapeErrors(model.calendar, now);
    const zone = isObject(model.calendar) ? model.calendar.timeZone : undefined;
    if (typeof zone === 'string' && zone && !isTimeZone(zone)) {
        out.push(`calendar.timeZone "${zone}" is no time zone; write a zone name such as "Europe/Amsterdam" (an offset such as "+01:00" is not one)`);
    }
    return out;
}

/** The calendar as it is stored: the known keys in a fixed order, the rest dropped with a repair. */
export function canonicalCalendar(src: unknown, repairs: string[]): Record<string, unknown> | undefined {
    if (!isObject(src) || !isObject(src.calendar)) return undefined;
    const cal = src.calendar;
    const dropped = Object.keys(cal).filter((k) => !CALENDAR_KEYS.includes(k));
    if (dropped.length) repairs.push(`dropped calendar keys ${dropped.join(', ')}`);
    const out: Record<string, unknown> = {};
    for (const key of CALENDAR_KEYS) if (cal[key] !== undefined) out[key] = cal[key];
    return out;
}

export type CalendarChange = { created: boolean; changed: boolean; removed: boolean; zoneChanged: boolean; from: string | null; to: string | null };

const zoneOf = (model: unknown): string | null => (isObject(model) && isObject(model.calendar) && typeof model.calendar.timeZone === 'string' ? model.calendar.timeZone : null);

/** What a save does to the calendar: made, changed (the table must be rebuilt), removed, its zone moved. */
export function calendarChange(before: unknown, after: unknown): CalendarChange {
    const had = isObject(before) && isObject(before.calendar);
    const has = isObject(after) && isObject(after.calendar);
    const from = zoneOf(before);
    const to = zoneOf(after);
    const same = JSON.stringify(canonicalCalendar(before, []) ?? null) === JSON.stringify(canonicalCalendar(after, []) ?? null);
    return { created: !had && has, changed: has && !same, removed: had && !has, zoneChanged: had && has && from !== to, from, to };
}
