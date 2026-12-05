// GENERATED from agent-hub/src/components/projects/frame/myWorkModel.ts by scripts/gen-shared-mirror.mjs — do not edit
// What the "My work" strip on Tasks lists, as data: my open tasks that are due (or late) within a week, the meetings
// that start in the next seven days and the approvals that wait for me. Kept apart from the strip so the windows
// are tested without rendering.

import { todayKey } from './taskText';
import type { MyTask } from './myTasksModel';

/** How far ahead the strip looks, in days. */
const WORK_WINDOW_DAYS = 7;

/** `YYYY-MM-DD` of the day `days` after `today`. */
function addDays(today: string, days: number): string {
    const [y = 1970, m = 1, d = 1] = today.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** My open tasks with a date on or before a week from now (late ones first), earliest first. Tasks without a date are not "due". */
export function tasksDueSoon(items: readonly MyTask[], today = todayKey()): MyTask[] {
    const end = addDays(today, WORK_WINDOW_DAYS);
    return items
        .filter(({ task }) => task.status !== 'done' && !!task.dueDate && task.dueDate <= end)
        .sort((a, b) => (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? '') || a.task.title.localeCompare(b.task.title));
}

/** One calendar meeting as the strip lists it. */
export interface StripMeeting {
    id: string;
    title: string;
    /** The calendar's own start, a moment or (whole day) a date. */
    start: string;
    /** The start as a time, or the local midnight of a whole day. */
    at: number;
    /** A whole-day meeting has no time of day. */
    dateOnly: boolean;
}

/** One calendar moment: a bare date is a whole day at LOCAL midnight (as UTC it would be a day early in the west). */
function parseStart(value: string | null | undefined): { date: Date; dateOnly: boolean } | null {
    if (!value) return null;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const date = dateOnly ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) : new Date(value);
    return Number.isNaN(date.getTime()) ? null : { date, dateOnly };
}

/** What a calendar hands over of a meeting. */
export interface RawMeeting { title?: string; start?: string | null; talkToken?: string; eventId?: string }

/** The meetings that start between now (or earlier today, for a whole day) and a week from now, soonest first. */
export function meetingsNextWeek(sources: ReadonlyArray<readonly RawMeeting[] | null | undefined>, now = new Date()): StripMeeting[] {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const to = now.getTime() + WORK_WINDOW_DAYS * 86_400_000;
    const out: StripMeeting[] = [];
    sources.forEach((list, s) => (list ?? []).forEach((m, i) => {
        const when = parseStart(m.start);
        if (!when || !m.start) return;
        const at = when.date.getTime();
        // A timed meeting that has begun is not "upcoming"; a whole day is until it ends.
        if (at > to || at < (when.dateOnly ? from : now.getTime())) return;
        out.push({ id: `${s}:${m.talkToken ?? m.eventId ?? i}:${at}`, title: m.title ?? '', start: m.start, at, dateOnly: when.dateOnly });
    }));
    return out.sort((a, b) => a.at - b.at);
}
