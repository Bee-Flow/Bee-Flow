/**
 * The words of one row of "Your tasks" (./CoworkTaskRows.tsx) besides its title and status: when it runs and its goal
 * (left), and what comes next (right): "Next: Tomorrow, 09:00", "Now", "Waits for you", "Waits for a new mail",
 * "Ran once". Pure: the clock and the locale come in.
 *
 * A task that failed, and one that waits for its steps to be approved, never promises a next run: nothing happens
 * until its owner did what its card under Needs you asks, so the row says "Waits for you". The status says the rest
 * in its one word (./coworkTaskStatus.ts); there is no second word for it.
 */
import { waitsForSteps } from '@/utils/coworkTaskState';
import { isMailTriggerItem } from './mailTrigger';
import type { TaskStatus } from './coworkTaskStatus';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

type RowItem = Pick<CoworkItem, 'isActive' | 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'trigger' | 'setup' | 'planId'> & { triggerKind?: string | null };

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

/** "Today, 09:00", "Tomorrow, 09:00", "Tue 1 Dec, 09:00", on the reader's clock and in their language. */
export function momentWords(at: Date, t: TranslateFn, locale: string | undefined, now: Date = new Date()): string {
    // The 24-hour clock the schedules are written in ("Every Friday 16:00"), never an AM/PM beside it.
    const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (sameDay(at, now)) return t('cowork_home.next.today', 'Today, {time}', { time });
    if (sameDay(at, tomorrow)) return t('cowork_home.next.tomorrow', 'Tomorrow, {time}', { time });
    const date = at.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
    return t('cowork_home.next.on', '{date}, {time}', { date, time });
}

/** What starts it when it is not the clock, as "waits for …"; null for the clock. */
function waitsFor(item: RowItem, t: TranslateFn): string | null {
    if (isMailTriggerItem({ triggerKind: item.triggerKind ?? null, trigger: item.trigger })) return t('cowork_home.next.mail', 'Waits for a new mail');
    switch (item.triggerKind) {
        case 'after_cowork': return t('cowork_home.next.after', 'Waits for the other assignment');
        case 'webhook': return t('cowork_home.next.webhook', 'Waits for a call');
        case 'row': return t('cowork_home.next.row', 'Waits for a new row');
        case 'file': return t('cowork_home.next.file', 'Waits for a new file');
        default: return null;
    }
}

/** Its next start, when it is switched on and that start is still to come. */
function dueAt(item: RowItem, now: Date): Date | null {
    const at = item.nextRunAt ? new Date(item.nextRunAt) : null;
    if (!at || Number.isNaN(at.getTime()) || item.isActive === false) return null;
    return at.getTime() >= now.getTime() ? at : null;
}

const repeats = (item: RowItem): boolean => !!item.repeatInterval || (Array.isArray(item.daysOfWeek) && item.daysOfWeek.length > 0);

/** When it last ran: "Ran today, 18:32"; '' when it never did. */
export function lastLine(item: Pick<CoworkItem, 'lastRunAt'>, t: TranslateFn, locale: string, now: Date = new Date()): string {
    const at = item.lastRunAt ? new Date(item.lastRunAt) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    return t('cowork_home_flow.row.last', 'Last run: {when}', { when: momentWords(at, t, locale, now) });
}

/** The right-hand line of a row; empty when there is nothing to say (paused). */
export function nextLine(item: RowItem, status: TaskStatus, t: TranslateFn, locale: string, now: Date = new Date()): string {
    if (status === 'running' || status === 'testing') return t('cowork_home.next.now', 'Now');
    if (status === 'paused') return '';
    if (status === 'failed' || waitsForSteps(item)) return t('cowork_home.next.waits', 'Waits for you');
    const event = waitsFor(item, t);
    if (event) return event;
    const due = dueAt(item, now);
    const finished = status === 'done' || status === 'nothing' || status === 'ran';
    if (!due) return finished && !repeats(item) ? t('cowork_home.next.ran_once', 'Ran once') : '';
    return t('cowork_home.next.next', 'Next: {when}', { when: momentWords(due, t, locale, now) });
}
