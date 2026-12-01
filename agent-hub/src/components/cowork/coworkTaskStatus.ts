/**
 * The one status vocabulary of a task, everywhere it is shown (the home's rows, the task's header, its runs):
 *
 *   Done · Failed · Needs you · Scheduled · Running · Testing · Paused · Nothing to do · Stopped
 *
 * One function decides it, from the task and the cards that wait for its owner (./coworkNeedsModel.ts). In order:
 *
 *   Testing      its steps are being made, changed or tried right now, by whoever started that;
 *   Running      a run is on the go (@/api/coworkState isRunning, the one predicate);
 *   Failed       a card that says something is wrong (a fix, a repair, a sign-in), a sign-in that ran out, or a
 *                last run that failed. Before Paused: the server pauses a task by itself when an app needs a
 *                sign-in again or a budget is reached, and that is not a pause its owner chose;
 *   Paused       switched off by its owner (the server says who switched it off; an older one does not, and then only an
 *                assignment that would start by itself counts as paused);
 *   Needs you    a card that asks something (approve the steps, choose after a set-up that did not work, a message
 *                to send, a review, ...), a run that waits for a decision, or a task that waits for its steps, a time or
 *                a budget before it runs at all;
 *   Scheduled    it is on and runs again by itself, whatever its last run did; or it has not run yet and waits for its
 *                start. How the last run went is told beside it, never as the state of an assignment that goes on;
 *   Stopped      its one run was stopped by its owner, or its owner chose not to send. No failure;
 *   Nothing to do  its one run checked and found nothing to do (its outcome, server core/cowork/runOutcome.mts);
 *   Done         its one run went well.
 *
 * One word per state: a task that failed says Failed and nothing beside it, and the server gives every failed task a
 * card under Needs you (usecases/coworkNeedsYou.mts), so the home and the task always agree.
 */
import { BLOCKS, type NeedCardData } from './coworkNeedsModel';
import { endedByOwner, isMaking, isRunning } from '@/api/coworkState';
import { waitsForSteps, waitingForFirstRun } from '@/utils/coworkTaskState';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

export type TaskStatus = 'done' | 'failed' | 'needs' | 'scheduled' | 'running' | 'testing' | 'paused' | 'nothing' | 'stopped';

type StatusItem = Pick<CoworkItem, 'id' | 'isActive' | 'lastStatus' | 'lastRunAt' | 'nextRunAt' | 'runCount' | 'currentRunStartedAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'setup' | 'planId' | 'running' | 'planJob' | 'inactiveReason'>;

export interface TaskStatusFacts {
    /** Cowork is setting up or trying its steps now. */
    testing?: boolean;
    /** The steps on screen wait for its owner, also while the card that says so is not read yet. */
    waits?: boolean;
    /** The outcome code of its newest finished run (GET /api/cowork/home `outcomes`). */
    outcome?: string | null;
}

const FAILED_RUN = new Set(['error', 'failed', 'needs_reauth', 'incomplete', 'timeout', 'cancelled']);
const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);

/** It starts by itself: on a clock that repeats, or on an event (a mail, another task, a call). */
export function startsByItself(item: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>): boolean {
    if (item.repeatInterval || (Array.isArray(item.daysOfWeek) && item.daysOfWeek.length > 0)) return true;
    return !!item.triggerKind && item.triggerKind !== 'schedule';
}

/** The strongest thing that waits for this task: a problem over a question; null when nothing waits. */
type StatusCard = Pick<NeedCardData, 'itemId' | 'kind' | 'connection'>;
function blockOf(itemId: string, cards: readonly StatusCard[]): 'failed' | 'needs' | 'paused' | null {
    let found: 'failed' | 'needs' | 'paused' | null = null;
    for (const card of cards) {
        if (card.itemId !== itemId) continue;
        if (card.kind === 'sign_in' && card.connection?.canResume) {
            found ??= 'paused';
            continue;
        }
        if (BLOCKS[card.kind] === 'failed') return 'failed';
        found = 'needs';
    }
    return found;
}

/** Its owner switched it off. An older server does not say who did: then it counts where it would start by itself. */
export function pausedByOwner(item: StatusItem): boolean {
    if (item.isActive !== false) return false;
    return item.inactiveReason ? item.inactiveReason === 'owner' : startsByItself(item);
}

/** It is off until its owner did something: looked at its steps, chose a time, raised its limit. */
const WAITS_FOR: ReadonlySet<string> = new Set(['review', 'choose_time', 'budget']);
const offUntilOwner = (item: StatusItem): boolean => item.isActive === false && WAITS_FOR.has(item.inactiveReason ?? '');

/** Where its own runs leave it, when nothing else decides. */
function fromLastRun(item: StatusItem, outcome: string | null | undefined): TaskStatus {
    if (waitingForFirstRun(item)) return 'running';
    if (item.isActive !== false && startsByItself(item)) return 'scheduled';
    if (!item.lastRunAt && !item.runCount) return 'scheduled';
    if (endedByOwner(item.lastStatus)) return 'stopped';
    if (item.lastStatus === 'success') return outcome === 'nothing_to_do' ? 'nothing' : 'done';
    return 'scheduled';
}

const asksOwner = (item: StatusItem, waits: boolean | undefined): boolean =>
    waits === true || WAITING_RUN.has(item.lastStatus ?? '') || waitsForSteps(item) || offUntilOwner(item);

export function taskStatus(item: StatusItem, cards: readonly StatusCard[] = [], facts: TaskStatusFacts = {}): TaskStatus {
    if (facts.testing || isMaking(item.planJob)) return 'testing';
    if (isRunning(item)) return 'running';
    const block = blockOf(item.id, cards);
    if (block === 'paused' || block === 'failed') return block;
    if (FAILED_RUN.has(item.lastStatus ?? '')) return 'failed';
    if (pausedByOwner(item)) return 'paused';
    if (block === 'needs' || asksOwner(item, facts.waits)) return 'needs';
    return fromLastRun(item, facts.outcome);
}

const WORDS: Readonly<Record<TaskStatus, readonly [string, string]>> = {
    done: ['cowork_home.status.done', 'Done'],
    failed: ['cowork_home.status.failed', 'Failed'],
    needs: ['cowork_home.status.needs', 'Needs you'],
    scheduled: ['cowork_home.status.scheduled', 'Scheduled'],
    running: ['cowork_home.status.running', 'Running'],
    testing: ['cowork_home.status.testing', 'Testing'],
    paused: ['cowork_home.status.paused', 'Paused'],
    nothing: ['cowork_home.status.nothing', 'Nothing to do'],
    stopped: ['cowork_task.status.stopped', 'Stopped'],
};

/** The status in words. */
export function taskStatusLabel(status: TaskStatus, t: TranslateFn): string {
    const [key, en] = WORDS[status];
    return t(key, en);
}
