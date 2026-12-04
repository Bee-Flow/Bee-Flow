/**
 * Where a task stands between its runs, read from what the server says about it. Ports of the web's
 * `utils/coworkTaskState.ts` and the pure answers of `api/coworkState.ts` (pinned by taskStatus.lockstep.test.ts).
 */

import type { CoworkPlanJob, CoworkSchedule } from './types';

type StateItem = Pick<
    CoworkSchedule,
    | 'isActive'
    | 'nextRunAt'
    | 'repeatInterval'
    | 'daysOfWeek'
    | 'triggerKind'
    | 'lastRunAt'
    | 'runCount'
    | 'lastStatus'
    | 'planId'
    | 'setup'
    | 'currentRunStartedAt'
    | 'running'
>;

/** A run of it is on the go: its last status says so, or a run of it is still open. */
export const isRunning = (item: Pick<StateItem, 'lastStatus' | 'currentRunStartedAt' | 'running'> | null | undefined): boolean =>
    !!item && (item.lastStatus === 'running' || !!item.currentRunStartedAt || item.running === true);

/** Its steps are being made (and tested), or a change of them is being worked out. */
export const isMaking = (job: Pick<CoworkPlanJob, 'status'> | null | undefined): boolean => job?.status === 'running';

/** The last statuses of a task that ended by its owner's own choice: no failure, and no card. */
export const endedByOwner = (status: string | null | undefined): boolean => status === 'stopped';

/** It waits for its owner before it runs at all: it was started to get fixed steps, and none is approved yet. */
export function waitsForSteps(item: Pick<StateItem, 'setup' | 'planId'> | null | undefined): boolean {
    const steps = item?.setup?.steps;
    return (steps === 'wanted' || steps === 'failed') && !item?.planId;
}

const onTheClock = (item: Pick<StateItem, 'triggerKind'>): boolean => !item.triggerKind || item.triggerKind === 'schedule';
const repeats = (item: Pick<StateItem, 'repeatInterval' | 'daysOfWeek'>): boolean => !!item.repeatInterval || !!item.daysOfWeek?.length;

/** The clock can start this active one-off as soon as its scheduled time has passed. */
export function dueOnce(item: Pick<StateItem, 'isActive' | 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>, now = Date.now()): boolean {
    return item.isActive === true && onTheClock(item) && !repeats(item) && Date.parse(item.nextRunAt ?? '') <= now;
}

/** A one-off on the clock that has had its run and has no new time: nothing is left to pause. */
export function oneOffRan(item: Pick<StateItem, 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'lastRunAt' | 'nextRunAt'>): boolean {
    const ran = Date.parse(item.lastRunAt ?? '');
    const next = Date.parse(item.nextRunAt ?? '');
    return onTheClock(item) && !repeats(item) && Number.isFinite(ran) && !(next > ran);
}

/** The first run of an active one-off whose planned time has arrived. */
export function dueFirstRun(item: StateItem): boolean {
    return !item.lastRunAt && !item.runCount && dueOnce(item);
}

/** The first run is ready for the scheduler to pick up. */
export function waitingForFirstRun(item: StateItem): boolean {
    return (!item.lastStatus || item.lastStatus === 'pending') && !waitsForSteps(item) && dueFirstRun(item);
}

/** It starts by itself: on a clock that repeats, or on an event (a mail, another task, a call). */
export function startsByItself(item: Pick<StateItem, 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>): boolean {
    if (item.repeatInterval || (Array.isArray(item.daysOfWeek) && item.daysOfWeek.length > 0)) return true;
    return !!item.triggerKind && item.triggerKind !== 'schedule';
}
