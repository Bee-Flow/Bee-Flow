/**
 * The next moment of a repeating Cowork item (next to stores/coworkStore.js, whose advanceSchedule calls this).
 *
 * ONE STEP is taken on the item's own calendar: its time zone, its time of day, its weekdays and the day of the month
 * it was set to (`stepOn`). "Every Monday at 09:00" stays 09:00 over a clock change, "Monday 00:30" stays Monday
 * wherever the server runs, and the 31st comes back after a February that has none. Only "every hour" counts elapsed
 * time.
 *
 * CATCHING UP. A server that was off from Friday to Monday leaves an hourly item three days behind, and one step at a
 * time it would then run once every minute tick until it has caught up: seventy runs, seventy model calls and seventy
 * notifications for work nobody was waiting for. So the rule is: run once, then move to the first moment that is still
 * ahead (`nextRunAfter`). The missed moments are skipped, not replayed. A one-off (no repeat) has no next moment.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { formatterFor, partsInZone, wallToInstant, daysInMonth } = nodeRequire('../utils/wallClock.js') as typeof import('../utils/wallClock.js');

/** When a repeating item runs. */
export interface Clock {
    repeatInterval?: string | null;
    daysOfWeek?: readonly string[] | null;
    /** An IANA zone; an unknown one counts as the default. */
    timezone?: string | null;
    /** `09:00`, the wall clock of the zone; without it, the time of the current moment there. */
    timeOfDay?: string | null;
    /** The day of the month it was set to; without it, the day of the current moment. */
    anchorDay?: number | null;
}

/** The zone an item without one counts in (the column's own default). */
export const DEFAULT_ZONE = 'Europe/Amsterdam';
const DOW_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const MONTHS: Readonly<Record<string, number>> = { monthly: 1, quarterly: 3, yearly: 12 };
const DAYS: Readonly<Record<string, number>> = { daily: 1, weekly: 7, biweekly: 14 };

/** The zone as Intl knows it; an unknown one is the default. */
export function zoneOf(timezone: string | null | undefined): string {
    if (!timezone) return DEFAULT_ZONE;
    try { formatterFor(timezone); return timezone; } catch { return DEFAULT_ZONE; }
}

/** The day of the month of a moment, on the calendar of the zone. */
export const dayIn = (at: string | number | Date, timezone: string | null | undefined): number => partsInZone(new Date(at), zoneOf(timezone)).day;

/** The date of a moment, on the calendar of the zone. */
export function dateIn(at: string | number | Date, timezone: string | null | undefined): string {
    const { year, month, day } = partsInZone(new Date(at), zoneOf(timezone));
    return `${year}-${month}-${day}`;
}

/** `09:00` as hours and minutes; null when it is no time of day. */
function timeOf(text: string | null | undefined): { hour: number; minute: number } | null {
    const [hour, minute] = (text ?? '').split(':').map(Number);
    return Number.isInteger(hour) && Number.isInteger(minute) && hour >= 0 && hour < 24 && minute >= 0 && minute < 60 ? { hour, minute } : null;
}

/** The days forward to the first allowed weekday after today; null when none is named. */
function daysToAllowed(today: number, allowed: ReadonlySet<string>, alternating: boolean): number | null {
    for (let n = 1; n <= 7; n += 1) {
        if (!allowed.has(DOW_TOKENS[(today + n) % 7])) continue;
        // A biweekly schedule can name several days in the same Monday–Sunday week.
        const crossesWeek = (today + 6) % 7 + n >= 7;
        return alternating && crossesWeek ? n + 7 : n;
    }
    return null;
}

/** The moment after `current` on the item's own calendar, or null when the item does not repeat. */
export function stepOn(clock: Clock, current: string | number | Date): string | null {
    const at = new Date(current);
    if (!Number.isFinite(at.getTime())) return null;
    const interval = clock.repeatInterval ?? '';
    const named = (clock.daysOfWeek ?? []).map((d) => String(d).toLowerCase().slice(0, 3));
    if (named.length === 0 && interval === 'hourly') return new Date(at.getTime() + 3_600_000).toISOString();
    const zone = zoneOf(clock.timezone);
    const now = partsInZone(at, zone);
    const { hour, minute } = timeOf(clock.timeOfDay) ?? now;
    const moment = (year: number, month: number, day: number) => new Date(wallToInstant(Date.UTC(year, month - 1, day, hour, minute), zone)).toISOString();
    const days = named.length > 0 || interval === 'weekdays'
        ? daysToAllowed(now.dayOfWeek, new Set(named.length > 0 ? named : WEEKDAYS), interval === 'biweekly')
        : DAYS[interval] ?? null;
    if (days !== null) return moment(now.year, now.month, now.day + days);
    const months = named.length > 0 ? undefined : MONTHS[interval];
    if (!months) return null;
    const ahead = now.month - 1 + months;
    const year = now.year + Math.floor(ahead / 12);
    const month = (ahead % 12) + 1;
    return moment(year, month, Math.min(clock.anchorDay ?? now.day, daysInMonth(year, month)));
}

/**
 * How many steps one catch-up may take. An hourly item that was off for five years stays under it; past it the item
 * is still behind, runs again on the next tick and catches up further, which is slow but never stuck.
 */
export const MAX_CATCH_UP_STEPS = 50_000;

/** The first moment after `current` that lies after `now`, or null for a one-off. */
export function nextRunAfter(current: string | number | Date, clock: Clock, now: Date = new Date()): string | null {
    const limit = now.getTime();
    let next = stepOn(clock, current);
    for (let step = 0; next !== null && step < MAX_CATCH_UP_STEPS; step += 1) {
        const at = new Date(next).getTime();
        // An unreadable date ends the loop rather than spinning on NaN comparisons.
        if (!Number.isFinite(at) || at > limit) break;
        next = stepOn(clock, next);
    }
    return next;
}
