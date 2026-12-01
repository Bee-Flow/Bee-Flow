/**
 * Pausing and resuming a task, and what else puts it on or off (routes/cowork.js toggle and PUT, ./coworkPlan.mts after
 * an approval, ./coworkStart.mts). What it says about why it is off is stores/coworkClock.mts InactiveReason.
 *
 *   - RESUME never runs a moment that passed during the pause: a repeating task comes back on its next moment, and a
 *     task that runs once is refused when its moment is gone and it never ran (it needs a new time, or Run now). One
 *     that did run is simply over.
 *   - A NEW MOMENT for a task that its own end switched off switches it on again. A pause its owner chose stays.
 *   - APPROVED for the first time, a task that was paused for its owner's look (handed over, from a template) goes on;
 *     one that has no moment of its own yet waits for one.
 */

import { createRequire } from 'node:module';
import type { InactiveReason } from '../stores/coworkClock.mts';
import { heldForSetup } from '../core/cowork/taskSetup.mts';
import { isRepeating } from '../core/cowork/runShared.mts';
import { startsOnEvent } from './coworkStepsNeeded.mts';
import type { TaskSetup } from '../stores/coworkSetup.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export interface PausedItem {
    id: string; isActive?: boolean | null; inactiveReason?: string | null; triggerKind?: string | null; repeatInterval?: string | null; daysOfWeek?: string[] | null;
    nextRunAt?: string | null; lastRunAt?: string | null; runCount?: number | null; planId?: string | null; planAutomationId?: string | null; setup?: TaskSetup | null;
}

export interface PauseDeps {
    store: {
        updateSchedule: (id: string, updates: { isActive?: boolean; inactiveReason?: InactiveReason | null }) => Promise<unknown>;
        moveToNextMoment: (id: string) => Promise<string | null>;
    };
    now: () => Date;
}

// Without an extension: the route tests swap the store under exactly this request string.
export const pauseDeps = (): PauseDeps => ({ store: nodeRequire('../stores/coworkStore') as PauseDeps['store'], now: () => new Date() });

const passed = (at: string | null | undefined, now: Date): boolean => !!at && new Date(at) <= now;

/** It runs once, its moment is gone, and it ran: there is nothing left to resume. */
const ranAlready = (item: PausedItem): boolean => !!item.lastRunAt && !!item.nextRunAt && new Date(item.lastRunAt) >= new Date(item.nextRunAt);

/** What resuming does: it goes on, moves on first, or has nothing to go on with. Throws when it needs a new time. */
export function resumeOf(item: PausedItem, now: Date): 'on' | 'move' | 'ran' {
    if (startsOnEvent(item) || !passed(item.nextRunAt, now)) return 'on';
    if (isRepeating(item)) return 'move';
    if (ranAlready(item)) return 'ran';
    throw new HttpError(409, 'cowork_time_passed', 'Its time has passed while it was paused. Choose a new time, or run it now.');
}

/** Put a paused task on again. Answers whether it is on now (a task that ran its one time stays off). */
export async function resume(item: PausedItem, deps: PauseDeps = pauseDeps()): Promise<{ isActive: boolean; code?: 'already_ran' }> {
    const how = resumeOf(item, deps.now());
    if (how === 'ran') return { isActive: false, code: 'already_ran' };
    if (how === 'move') await deps.store.moveToNextMoment(item.id);
    await deps.store.updateSchedule(item.id, { isActive: true });
    return { isActive: true };
}

/** Pause a task that is on, resume one that is off. */
export async function toggled(item: PausedItem, deps: PauseDeps = pauseDeps()): Promise<{ isActive: boolean; code?: 'already_ran' }> {
    if (!item.isActive) return resume(item, deps);
    await deps.store.updateSchedule(item.id, { isActive: false });
    return { isActive: false };
}

/** Switched off by its own end: said so, or (an older one) a task that runs once, ran, and is off. */
const ended = (item: PausedItem): boolean => item.isActive === false
    && (item.inactiveReason === 'ended' || (!item.inactiveReason && !isRepeating(item) && !startsOnEvent(item) && ranAlready(item)));

/**
 * What a new moment (or a new start) does to a task that is off, as fields of the same update: on again after its own
 * end, and on (or on once its steps are approved) when it only waited for a moment. Nothing for any other.
 */
export function wakeOf(item: PausedItem, nextRunAt: string | null | undefined, now: Date): { isActive?: boolean; inactiveReason?: InactiveReason | null } {
    if (item.isActive !== false || !nextRunAt || passed(nextRunAt, now)) return {};
    if (ended(item)) return { isActive: true };
    if (item.inactiveReason !== 'choose_time') return {};
    const waits = heldForSetup(item) || (!!item.planAutomationId && !item.planId);
    return waits ? { inactiveReason: 'review' } : { isActive: true };
}

/** A new start on an event does the same: a task that was over, or waited for a moment, can start again. */
export function wakeForEvent(item: PausedItem): { isActive?: boolean; inactiveReason?: InactiveReason | null } {
    if (item.isActive !== false) return {};
    if (ended(item)) return { isActive: true };
    return item.inactiveReason === 'choose_time' ? { inactiveReason: 'review' } : {};
}

/** Where an approval leaves the task: on, still paused (its owner paused it), or waiting for a moment to be chosen. */
export type Activation = 'on' | 'paused' | 'choose_time';

/** The steps are approved: a task that was paused for its owner's look goes on. */
export async function afterApproval(item: PausedItem, deps: PauseDeps = pauseDeps()): Promise<Activation> {
    if (item.isActive !== false) return 'on';
    if (item.inactiveReason === 'choose_time') return 'choose_time';
    if (item.inactiveReason !== 'review') return 'paused';
    try {
        return (await resume(item, deps)).isActive ? 'on' : 'paused';
    } catch {
        await deps.store.updateSchedule(item.id, { inactiveReason: 'choose_time' });
        return 'choose_time';
    }
}
