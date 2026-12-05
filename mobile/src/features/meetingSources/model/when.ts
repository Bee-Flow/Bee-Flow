/**
 * When a meeting is: parsing, length, time range and the date block. The logic
 * is the generated mirror of agent-hub pages/meeting-notes/lib/upcomingWhen
 * (../mirror/upcomingWhen); these wrappers accept any value, as the phone's
 * callers hand over untyped payload fields.
 *
 * `null` means UNKNOWN throughout, never "now" and never zero. An all-day
 * event arrives from both providers as a bare date ("2026-07-18"), which
 * `new Date()` reads as UTC midnight — a day early anywhere west of
 * Greenwich — so it is parsed as LOCAL midnight and marked `dateOnly`.
 */

import * as mirror from '../mirror/upcomingWhen';
import type { WhenInput } from '../mirror/upcomingWhen';

export interface When {
    date: Date;
    dateOnly: boolean;
}

export const parseWhen = (value: unknown): When | null => mirror.parseWhen(value as WhenInput);

/** Whole minutes, or null: a missing side, an all-day event, or an end not after the start. */
export const meetingDurationMinutes = (start: unknown, end: unknown): number | null =>
    mirror.meetingDurationMinutes(start as WhenInput, end as WhenInput);

/** "Thu 12 Sep" in pieces for the date block, or null without a start. */
export const dateBlockParts = (start: unknown): { weekday: string; day: string; month: string } | null =>
    mirror.dateBlockParts(start as WhenInput);

/** "14:00–15:00", "14:00", or '' — an all-day event has no time range. */
export const timeRange = (start: unknown, end: unknown): string => mirror.timeRange(start as WhenInput, end as WhenInput);
