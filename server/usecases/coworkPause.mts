/**
 * Pausing and resuming a task, and what else puts it on or off (routes/cowork.js toggle and PUT, ./coworkPlan.mts after
 * an approval, ./coworkStart.mts). What it says about why it is off is stores/coworkClock.mts InactiveReason.
 *
 *   - RESUME never runs a moment that passed during the pause: a repeating task comes back on its next moment, and a
 *     task that runs once is refused when its moment is gone (it needs a new time, or Run now): it ran already, or its
 *     time passed during the pause.
 *   - A NEW MOMENT for a task that its own end switched off switches it on again. A pause its owner chose stays.
 *   - APPROVED for the first time, a task that was paused for its owner's look (handed over, from a template) goes on;
 *     one that has no moment of its own yet waits for one.
 */

import { createRequire } from 'node:module';
import { INACTIVE_REASONS, isOver, type InactiveReason, type PauseState } from '../stores/coworkClock.mts';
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

/** Match the state we acted on when the update reaches the database. */
export const pauseState = (item: PausedItem): PauseState =>
    item.isActive ? 'active' : INACTIVE_REASONS.find(reason => reason === item.inactiveReason) ?? 'unspecified';

export interface PauseDeps {
    store: {
        updateSchedule: (id: string, updates: { isActive?: boolean; inactiveReason?: InactiveReason | null }, expected?: PauseState) => Promise<unknown>;
        moveToNextMoment: (id: string) => Promise<string | null>;
    };
    now: () => Date;
}

// Without an extension: the route tests swap the store under exactly this request string.
export const pauseDeps = (): PauseDeps => ({ store: nodeRequire('../stores/coworkStore') as PauseDeps['store'], now: () => new Date() });

const passed = (at: string | null | undefined, now: Date): boolean => !!at && new Date(at) <= now;

const refused = (message: string) => new HttpError(409, 'cowork_time_passed', message);

/** A stale Resume action is never an approval. Only afterApproval may release a review hold. */
export function assertManualResume(item: PausedItem) {
    if (item.inactiveReason === 'review' || heldForSetup(item)) {
        throw new HttpError(409, 'cowork_waits_for_steps', 'Review and approve the steps before resuming this assignment.');
    }
    if (item.inactiveReason === 'choose_time') throw refused('Choose a new time before resuming this assignment.');
}

export const changedPause = () => new HttpError(409, 'cowork_pause_changed', 'This assignment changed. Check its current status before trying again.');

/** What resuming does: it goes on, or moves on first. Throws when it needs a new time. */
export function resumeOf(item: PausedItem, now: Date): 'on' | 'move' {
    if (startsOnEvent(item)) return 'on';
    if (isOver(item)) throw refused('This assignment ran already, so there is nothing to resume. Choose a new time, or run it now.');
    if (!passed(item.nextRunAt, now)) return 'on';
    if (isRepeating(item)) return 'move';
    throw refused('Its time has passed while it was paused. Choose a new time, or run it now.');
}

/** Put a paused task on again. */
export async function resume(item: PausedItem, deps: PauseDeps = pauseDeps()): Promise<{ isActive: boolean }> {
    if (resumeOf(item, deps.now()) === 'move') await deps.store.moveToNextMoment(item.id);
    const saved = await deps.store.updateSchedule(item.id, { isActive: true }, pauseState(item));
    if (saved === false) throw changedPause();
    return { isActive: true };
}

/** Pause a task that is on, resume one that is off. */
export async function toggled(item: PausedItem, deps: PauseDeps = pauseDeps()): Promise<{ isActive: boolean }> {
    if (!item.isActive) {
        assertManualResume(item);
        return resume(item, deps);
    }
    const saved = await deps.store.updateSchedule(item.id, { isActive: false, inactiveReason: 'owner' }, 'active');
    if (saved === false) throw changedPause();
    return { isActive: false };
}

/** It is off because its one run is over. */
const ended = (item: PausedItem): boolean => item.isActive === false && isOver(item);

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
    } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'cowork_time_passed')) throw error;
        const saved = await deps.store.updateSchedule(item.id, { inactiveReason: 'choose_time' }, 'review');
        if (saved === false) throw changedPause();
        return 'choose_time';
    }
}
