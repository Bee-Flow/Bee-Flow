/**
 * The one status vocabulary of a task, everywhere it is shown (the home's rows, the task's header, its runs):
 *
 *   Done · Ran · Failed · Needs you · On · Running · Testing · Paused · Nothing to do
 *
 * One function decides it, from the task and the cards that wait for its owner (./coworkNeedsModel.ts). In order:
 *
 *   Testing      Cowork is making its steps and trying them right now (the server's job, or a try-out on screen);
 *   Running      a run is on the go (api/coworkState.ts `isRunning`);
 *   Failed       a card that says something is wrong (a fix, a repair, a sign-in), a sign-in that ran out, a budget
 *                that is used up, or a last run that failed. Before Paused: the server pauses a task by itself when an
 *                app needs a sign-in again or a budget is reached, and that is not a pause its owner chose;
 *   Paused       switched off by its owner before or between its runs;
 *   Needs you    a card that asks something (approve the steps, choose after a set-up that did not work, a message
 *                to send, a review, ...), a run that waits for a decision, or a task that waits for its steps, for its
 *                owner's look or for a time before it runs at all;
 *   On           it starts by itself again (a clock that repeats, an event), or its one start is still to come;
 *   Nothing to do  its one run checked and found nothing to do (its outcome, server core/cowork/runOutcome.mts);
 *   Done         its one run went well;
 *   Ran          its one run is over and ended by its owner's own choice (Stop, Don't send): neither good nor bad.
 *
 * One word per state: a task that failed says Failed and nothing beside it, and the server gives every failed task a
 * card under Needs you (usecases/coworkNeedsYou.mts), so the home and the task always agree.
 */
import { BLOCKS, type NeedCardData } from './coworkNeedsModel';
import { isMaking, isRunning } from '@/api/coworkState';
import { waitsForSteps, waitingForFirstRun } from '@/utils/coworkTaskState';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

export type TaskStatus = 'done' | 'failed' | 'needs' | 'scheduled' | 'running' | 'testing' | 'paused' | 'nothing' | 'ran';

type StatusItem = Pick<CoworkItem, 'id' | 'isActive' | 'lastStatus' | 'lastRunAt' | 'nextRunAt' | 'runCount' | 'currentRunStartedAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'setup' | 'planId'>
    & Partial<Pick<CoworkItem, 'running' | 'inactiveReason' | 'planJob'>>;

export interface TaskStatusFacts {
    /** Cowork is setting up or trying its steps now. */
    testing?: boolean;
    /** The outcome code of its newest finished run (GET /api/cowork/home `outcomes`). */
    outcome?: string | null;
}

const FAILED_RUN = new Set(['error', 'failed', 'needs_reauth', 'incomplete', 'timeout', 'cancelled']);
const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);

/** It waits for its owner before it is on: their first look, or a time. */
const WAITING_OFF = new Set(['review', 'choose_time']);
/** Switched off by the server, for something its owner has to put right. */
const STOPPED_OFF = new Set(['budget', 'sign_in']);

/** It starts by itself: on a clock that repeats, or on an event (a mail, another task, a call). */
export function startsByItself(item: Pick<StatusItem, 'repeatInterval' | 'daysOfWeek' | 'triggerKind'>): boolean {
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

/** Its one start is still to come: on, with a moment that has not passed. */
function startToCome(item: StatusItem): boolean {
    return item.isActive !== false && !!item.nextRunAt && Date.parse(item.nextRunAt) > Date.now();
}

/** Where the task's own last run leaves it, when nothing else decides. */
function fromLastRun(item: StatusItem, outcome: string | null | undefined): TaskStatus {
    if (waitingForFirstRun(item)) return 'running';
    if (startsByItself(item) || startToCome(item) || (!item.lastRunAt && !item.runCount)) return 'scheduled';
    if (item.lastStatus === 'success') return outcome === 'nothing_to_do' ? 'nothing' : 'done';
    return item.inactiveReason === 'ended' || item.lastStatus === 'stopped' ? 'ran' : 'scheduled';
}

/** Its owner switched it off before or between its runs; a one-off that ran is over, not paused. */
function pausedByOwner(item: StatusItem): boolean {
    if (item.isActive !== false || item.inactiveReason === 'ended') return false;
    return item.inactiveReason === 'owner' || startsByItself(item);
}

/** What is wrong with it or asked of its owner, in that order; null when nothing is. */
function waitingStatus(item: StatusItem, cards: readonly StatusCard[]): TaskStatus | null {
    const block = blockOf(item.id, cards);
    if (block === 'paused' || block === 'failed') return block;
    const lastStatus = item.lastStatus ?? '';
    const reason = item.isActive === false ? item.inactiveReason ?? '' : '';
    if (FAILED_RUN.has(lastStatus) || STOPPED_OFF.has(reason)) return 'failed';
    const asks = block === 'needs' || WAITING_RUN.has(lastStatus) || waitsForSteps(item) || WAITING_OFF.has(reason);
    if (pausedByOwner(item) && !WAITING_OFF.has(reason)) return 'paused';
    return asks ? 'needs' : null;
}

export function taskStatus(item: StatusItem, cards: readonly StatusCard[] = [], facts: TaskStatusFacts = {}): TaskStatus {
    if (facts.testing || isMaking(item.planJob)) return 'testing';
    if (isRunning(item)) return 'running';
    return waitingStatus(item, cards) ?? fromLastRun(item, facts.outcome);
}

const WORDS: Readonly<Record<TaskStatus, readonly [string, string]>> = {
    done: ['cowork_home.status.done', 'Done'],
    failed: ['cowork_home.status.failed', 'Failed'],
    needs: ['cowork_home.status.needs', 'Needs you'],
    scheduled: ['cowork_home_flow.status.on', 'On'],
    running: ['cowork_home.status.running', 'Running'],
    testing: ['cowork_home.status.testing', 'Testing'],
    paused: ['cowork_home.status.paused', 'Paused'],
    nothing: ['cowork_home.status.nothing', 'Nothing to do'],
    ran: ['cowork_home_flow.status.ran', 'Ran'],
};

/** The status in words. */
export function taskStatusLabel(status: TaskStatus, t: TranslateFn): string {
    const [key, en] = WORDS[status];
    return t(key, en);
}
