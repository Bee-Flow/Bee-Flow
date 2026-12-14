// GENERATED from agent-hub/src/utils/coworkTaskState.ts by scripts/gen-shared-mirror.mjs — do not edit
import type { CoworkItem } from '@/features/cowork/model/webTypes';

type WithApproval = Pick<CoworkItem, 'setup' | 'independence'>;

/** Match server core/cowork/taskSetup.mts. Only fixed steps can stop and ask. */
export function requiresApproval(item: WithApproval): boolean {
    if (item.independence === 'on_its_own') return false;
    return item.setup?.askFirst === true || item.independence === 'asks_before_sending' || item.independence === 'asks_everything';
}

/**
 * The task waits for its owner before it runs at all: it was started to get fixed steps, and none is approved yet
 * (server core/cowork/taskSetup.mts heldForSetup). Nothing runs by itself, so no next run is promised.
 */
export function waitsForSteps(item: Pick<CoworkItem, 'setup' | 'planId' | 'independence'> | null | undefined): boolean {
    const steps = item?.setup?.steps;
    return !!item && !item.planId && (steps === 'wanted' || steps === 'failed' || requiresApproval(item));
}

type ClockItem = Pick<CoworkItem, 'isActive' | 'nextRunAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>;

/** The clock can start this active one-off as soon as its scheduled time has passed. */
export function dueOnce(item: ClockItem, now = Date.now()): boolean {
    return item.isActive === true && (!item.triggerKind || item.triggerKind === 'schedule')
        && !item.repeatInterval && !item.daysOfWeek?.length && Date.parse(item.nextRunAt ?? '') <= now;
}

/** A one-off on the clock that has had its run and has no new time: nothing is left to pause. */
export function oneOffRan(item: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'lastRunAt' | 'nextRunAt'>): boolean {
    const ran = Date.parse(item.lastRunAt ?? '');
    const next = Date.parse(item.nextRunAt ?? '');
    return (!item.triggerKind || item.triggerKind === 'schedule') && !item.repeatInterval && !item.daysOfWeek?.length
        && Number.isFinite(ran) && !(next > ran);
}

/** The first run of an active one-off whose planned time has arrived. */
export function dueFirstRun(item: ClockItem & Pick<CoworkItem, 'lastRunAt' | 'runCount'>): boolean {
    return !item.lastRunAt && !item.runCount && dueOnce(item);
}

/** The first run is ready for the scheduler to pick up. */
export function waitingForFirstRun(item: Parameters<typeof dueFirstRun>[0] & Pick<CoworkItem, 'setup' | 'planId' | 'lastStatus'>): boolean {
    return (!item.lastStatus || item.lastStatus === 'pending') && !waitsForSteps(item) && dueFirstRun(item);
}
