/**
 * The words of one row of "Your tasks" (./CoworkTaskRows.tsx) besides its title and status: when it runs and its goal
 * (left), and what comes next (right): "Next: Tomorrow, 09:00", "Now", "Waits for a new mail", "Ran once". Pure: the clock and the locale come in.
 *
 * One that waits for its steps to be approved never promises a next run: nothing happens until its owner did what its
 * card under Needs you asks. One whose last RUN failed goes on at its next moment, and says so. That it waits for its
 * owner is the status's own word (./coworkTaskStatus.ts); there is no second one for it.
 */
import { waitsForSteps } from '@/utils/coworkTaskState';
import { clockWords } from './coworkSchedule';
import { isMailTriggerItem } from './mailTrigger';
import { isLiveStatus, runStatusFailed, type TaskStatus } from './coworkTaskStatus';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

type RowItem = Pick<CoworkItem, 'isActive' | 'timezone' | 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'trigger' | 'setup' | 'planId'> & { triggerKind?: string | null; lastStatus?: string | null };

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
export function lastLine(item: Pick<CoworkItem, 'lastRunAt' | 'timezone'>, t: TranslateFn, locale: string, now: Date = new Date()): string {
    const at = item.lastRunAt ? new Date(item.lastRunAt) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    return t('cowork_home_flow.row.last', 'Last run: {when}', { when: clockWords(at, item.timezone, t, locale, now) });
}

/** A due clock is not evidence that the runner actually started. */
function noFutureRun(item: RowItem, status: TaskStatus, t: TranslateFn, now: Date): string {
    if (status === 'scheduled' && item.isActive && item.nextRunAt) {
        const delay = now.getTime() - Date.parse(item.nextRunAt);
        if (delay > 120_000) return t('cowork_routines.home.overdue', 'Start time has passed. Check the assignment.');
        if (delay >= 0) return t('cowork_routines.home.due', 'Start time reached');
    }
    const finished = status === 'done' || status === 'nothing' || status === 'stopped';
    return finished && !repeats(item) ? t('cowork_home.next.ran_once', 'Ran once') : '';
}

/** The right-hand line of a row; empty when there is nothing to say (paused). */
export function nextLine(item: RowItem, status: TaskStatus, t: TranslateFn, locale: string, now: Date = new Date()): string {
    if (isLiveStatus(status)) return t('cowork_home.next.now', 'Now');
    if (status === 'paused' || waitsForSteps(item)) return '';
    // Something about its steps or a sign-in is wrong: no next run is promised before that is put right.
    if (status === 'failed' && !runStatusFailed(item.lastStatus)) return '';
    const event = item.isActive === false ? null : waitsFor(item, t);
    if (event) return event;
    const due = dueAt(item, now);
    if (!due) return noFutureRun(item, status, t, now);
    return t('cowork_home.next.next', 'Next: {when}', { when: clockWords(due, item.timezone, t, locale, now) });
}
