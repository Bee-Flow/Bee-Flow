/**
 * The clock of one Cowork item as writes on its row (next to stores/coworkStore.js, which re-exports these): moving a
 * repeating item to its next moment, and switching a one-off off once its one moment is over.
 *
 *   - A moment is worked out on the item's own calendar (./coworkNextRun.mts), read from the row at that instant, with
 *     the day of the month it was set to kept (`anchor_day`).
 *   - A new time its owner saved while the item ran stays: the row is only moved when its moment has passed.
 *   - A one-off is switched off with the reason 'ended', and only when its moment has passed: running it by hand before
 *     its time leaves that time standing. A new time later switches exactly such an item on again.
 *   - A moment whose run was stopped or cut off is over too (`passMoment`): it is never run again by itself. Only a
 *     cut-off run that is known to have changed and sent nothing leaves its moment standing (core/cowork/runRestart.mts).
 */

import { createRequire } from 'node:module';
import type { CoworkDb as Db, Row } from './lib/coworkDb.mts';
import { dateIn, dayIn, MONTHS, nextRunAfter, type Clock } from './coworkNextRun.mts';

const nodeRequire = createRequire(import.meta.url);

/** Why an item is off (cowork_schedules.inactive_reason). */
export const INACTIVE_REASONS = ['owner', 'ended', 'review', 'choose_time', 'budget', 'sign_in'] as const;
export type InactiveReason = typeof INACTIVE_REASONS[number];
export type PauseState = 'active' | 'unspecified' | InactiveReason;

/** The reasons that are no more than "it is off": a one-off with one of these that ran is over. */
const PLAINLY_OFF: ReadonlySet<string> = new Set(['', 'owner', 'ended']);

export interface OverItem { triggerKind?: string | null; repeatInterval?: string | null; daysOfWeek?: readonly string[] | null; nextRunAt?: string | null; lastRunAt?: string | null; inactiveReason?: string | null }

/** It runs once, by the clock, and its one run is over: said so, or it ran at or after its moment. */
export function isOver(item: OverItem): boolean {
    const reason = item.inactiveReason ?? '';
    if (reason === 'ended') return true;
    if (!PLAINLY_OFF.has(reason) || (item.triggerKind ?? 'schedule') !== 'schedule' || item.repeatInterval || item.daysOfWeek?.length) return false;
    return !!item.lastRunAt && !!item.nextRunAt && new Date(item.lastRunAt) >= new Date(item.nextRunAt);
}

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function daysOf(v: unknown): string[] | null {
    if (typeof v !== 'string' || !v) return null;
    try {
        const list = JSON.parse(v) as unknown;
        return Array.isArray(list) ? list.filter((d): d is string => typeof d === 'string') : null;
    } catch { return null; }
}

/**
 * The day of the month an item keeps when it is saved with the moment `nextRunAt`: the one it was set to, while it still
 * repeats by the same months and the date stays the same (another hour, or a save that changed nothing). Otherwise it is
 * counted from the new moment (null).
 */
export function anchorAfter(row: Row, updates: { nextRunAt?: unknown; repeatInterval?: unknown; timezone?: unknown }): number | null {
    const { nextRunAt, repeatInterval = row.repeat_interval, timezone = row.timezone } = updates;
    const was = row.next_run_at as Date | string | null;
    const months = typeof repeatInterval === 'string' && repeatInterval in MONTHS && repeatInterval === row.repeat_interval;
    if (!months || typeof row.anchor_day !== 'number' || !was || !nextRunAt) return null;
    return dateIn(nextRunAt as string, text(timezone)) === dateIn(was, text(timezone)) ? row.anchor_day : null;
}

/** The day of the month an item is set to: February does not move the 31st. */
export const anchorOf = (item: { anchorDay?: number | null; nextRunAt?: string | null; timezone?: string | null }): number | null =>
    item.anchorDay ?? (item.nextRunAt ? dayIn(item.nextRunAt, item.timezone) : null);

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

    /** The moment the item waits for, or ran for, passed: it is over. Answers whether there was one. */
    async function passMoment(id: string): Promise<boolean> {
        await ready();
        const due = await db.getOne(`SELECT id FROM cowork_schedules WHERE id = $1 AND trigger_kind = 'schedule' AND is_active = TRUE AND next_run_at <= NOW()`, [id]);
        if (!due) return false;
        if (!await moveOn(id)) await db.run(END_ONE_OFF, [id]);
        return true;
    }

    return { advanceSchedule, finishOneOff, moveToNextMoment, passMoment };
}
