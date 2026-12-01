/**
 * The clock of one Cowork item as writes on its row (next to stores/coworkStore.js, which re-exports these): moving a
 * repeating item to its next moment, and switching a one-off off once its one moment is over.
 *
 *   - A moment is worked out on the item's own calendar (./coworkNextRun.mts), read from the row at that instant, with
 *     the day of the month it was set to kept (`anchor_day`).
 *   - A new time its owner saved while the item ran stays: the row is only moved when its moment has passed.
 *   - A one-off is switched off with the reason 'ended', and only when its moment has passed: running it by hand before
 *     its time leaves that time standing. A new time later switches exactly such an item on again.
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db, Row } from './lib/coworkDb.mts';
import { dayIn, nextRunAfter, type Clock } from './coworkNextRun.mts';

const nodeRequire = createRequire(import.meta.url);

/** Why an item is off (cowork_schedules.inactive_reason). */
export const INACTIVE_REASONS = ['owner', 'ended', 'review', 'choose_time', 'budget', 'sign_in'] as const;
export type InactiveReason = typeof INACTIVE_REASONS[number];

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function daysOf(v: unknown): string[] | null {
    if (typeof v !== 'string' || !v) return null;
    try {
        const list = JSON.parse(v) as unknown;
        return Array.isArray(list) ? list.filter((d): d is string => typeof d === 'string') : null;
    } catch { return null; }
}

/** The clock of a row. */
const clockOf = (r: Row): Clock => ({
    repeatInterval: text(r.repeat_interval), daysOfWeek: daysOf(r.days_of_week), timezone: text(r.timezone), timeOfDay: text(r.time_of_day),
    anchorDay: typeof r.anchor_day === 'number' ? r.anchor_day : null,
});

const END_ONE_OFF = `UPDATE cowork_schedules SET is_active = FALSE, inactive_reason = 'ended'
    WHERE id = $1 AND repeat_interval IS NULL AND days_of_week IS NULL AND (next_run_at IS NULL OR next_run_at <= NOW())`;

export function makeCoworkClock({ db = nodeRequire('../db.js') as Db, ready = async () => {}, now = () => new Date() }: { db?: Db; ready?: () => Promise<unknown>; now?: () => Date } = {}) {
    /** Move the row to the first moment ahead of its own one, when that one has passed. Null: gone, or no repeat. */
    async function moveOn(id: string, from?: string | number | Date | null): Promise<string | null> {
        const row = await db.getOne('SELECT next_run_at, repeat_interval, days_of_week, time_of_day, timezone, anchor_day FROM cowork_schedules WHERE id = $1', [id]);
        if (!row) return null;
        const at = (row.next_run_at as Date | string | null) ?? from ?? null;
        if (!at) return null;
        const clock = clockOf(row);
        // Its owner chose a new moment meanwhile, or it ran before its time: that moment stands.
        if (new Date(at) > now()) return new Date(at).toISOString();
        const anchorDay = clock.anchorDay ?? dayIn(at, clock.timezone);
        const next = nextRunAfter(at, { ...clock, anchorDay }, now());
        if (next) await db.run('UPDATE cowork_schedules SET next_run_at = $1, anchor_day = $3 WHERE id = $2 AND next_run_at IS NOT DISTINCT FROM $4', [next, id, anchorDay, row.next_run_at ?? null]);
        return next;
    }

    /** After a run of a due moment: a repeating item moves on, a one-off is over. Answers the next moment, if any. */
    async function advanceSchedule(id: string, currentNextRun?: string | number | Date | null, _interval?: string | null, _daysOfWeek?: readonly string[] | null): Promise<string | null> {
        await ready();
        const next = await moveOn(id, currentNextRun);
        if (!next) await db.run(END_ONE_OFF, [id]);
        return next;
    }

    /** A one-off that ran is over, unless its moment is still ahead. */
    async function finishOneOff(id: string): Promise<void> {
        await ready();
        await db.run(END_ONE_OFF, [id]);
    }

    /** A paused item comes back on its next moment ahead, never at once for one that passed meanwhile. */
    async function moveToNextMoment(id: string): Promise<string | null> {
        await ready();
        return moveOn(id);
    }

    return { advanceSchedule, finishOneOff, moveToNextMoment };
}
