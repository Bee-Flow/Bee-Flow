/**
 * What the My work strip on top of My tasks lists, as data: my open tasks due
 * (or late) within a week, and the meetings that start in the next seven
 * days. The port of the web's projects/frame/myWorkModel.ts, pinned by
 * myWork.lockstep.test.ts.
 */

import type { MyTask } from './myTasks';
import { addDays, todayKey } from './taskText';

/** How far ahead the strip looks, in days. */
const WORK_WINDOW_DAYS = 7;

/** My open tasks with a date on or before a week from now (late ones first), earliest first. */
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
    start: string;
    /** The start as a time, or the local midnight of a whole day. */
    at: number;
    /** A whole-day meeting has no time of day. */
    dateOnly: boolean;
}

/** What a calendar hands over of a meeting. */
export interface RawMeeting {
    title?: string;
    start?: string | null;
    talkToken?: string;
    eventId?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** One calendar moment: a bare date is a whole day at LOCAL midnight. */
function parseStart(value: string | null | undefined): { date: Date; dateOnly: boolean } | null {
    if (!value) return null;
    const dateOnly = DATE_ONLY.test(value);
    const date = dateOnly ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) : new Date(value);
    return Number.isNaN(date.getTime()) ? null : { date, dateOnly };
}

/** The meetings that start between now (or earlier today, for a whole day) and a week from now, soonest first. */
export function meetingsNextWeek(sources: readonly (readonly RawMeeting[] | null | undefined)[], now = new Date()): StripMeeting[] {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const to = now.getTime() + WORK_WINDOW_DAYS * 86_400_000;
    const out: StripMeeting[] = [];
    sources.forEach((list, s) =>
        (list ?? []).forEach((m, i) => {
            const when = parseStart(m.start);
            if (!when || !m.start) return;
            const at = when.date.getTime();
            if (at > to || at < (when.dateOnly ? from : now.getTime())) return;
            out.push({ id: `${s}:${m.talkToken ?? m.eventId ?? i}:${at}`, title: m.title ?? '', start: m.start, at, dateOnly: when.dateOnly });
        }),
    );
    return out.sort((a, b) => a.at - b.at);
}
