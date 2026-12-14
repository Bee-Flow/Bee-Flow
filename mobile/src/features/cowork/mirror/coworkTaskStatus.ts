// GENERATED from agent-hub/src/components/cowork/coworkTaskStatus.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The one status vocabulary of a task, everywhere it is shown (the home's rows, the task's header, its runs):
 *
 *   Done · Stopped · Failed · Needs you · On · Starting · Running · Making the steps · Working on a change · Testing ·
 *   Stopping · Paused · Nothing to do
 *
 * One function decides it, from the task and the cards that wait for its owner (./coworkNeedsModel.ts). In order:
 *
 *   Stopping     its owner pressed Stop and it has not ended yet (./stopping.ts);
 *   Making the steps, Working on a change, Testing
 *                its steps are being made, a change of them is worked out, or they are tried (the server's job, or a
 *                test on screen);
 *   Running      a run is on the go (api/coworkState.ts `isRunning`);
 *   Failed       a card that says something is wrong (a fix, a repair, a sign-in), a sign-in that ran out, or
 *                a last run that failed. Before Paused: the server pauses a task by itself when an app needs a
 *                sign-in again, and that is not a pause its owner chose;
 *   Paused       switched off by its owner before or between its runs;
 *   Needs you    a card that asks something (approve the steps, choose after a set-up that did not work, a message
 *                to send, a review, ...), a run that waits for a decision, or a task that waits for its steps, for its
 *                owner's look, for a time or for a higher limit before it runs;
 *   On           it starts by itself again (a clock that repeats, an event), or its one start is still to come;
 *   Starting     its one start is due and no run of it has begun yet;
 *   Nothing to do  its one run checked and found nothing to do (its outcome, server core/cowork/runOutcome.mts);
 *   Done         its one run went well;
 *   Stopped      its one run was ended by its owner's own choice (Stop, Don't send): neither good nor bad.
 *
 * One word per state: a task that failed says Failed and nothing beside it, and the server gives every failed task a
 * card under Needs you (usecases/coworkNeedsYou.mts), so the home and the task always agree.
 */
import { BLOCKS, type NeedCardData } from '@/features/cowork/model/needCards';
import { endedByOwner, isMaking, isRunning, refusalCode } from './coworkState';
import { waitsForSteps, waitingForFirstRun } from './coworkTaskState';
import type { CoworkItem } from '@/features/cowork/model/webTypes';
import type { PlanJob } from '@/features/cowork/model/webTypes';
import type { TranslateFn } from '@/core/i18n';

/** What is done with its steps now, or that all of it is being stopped. */
export type TaskWork = 'making' | 'changing' | 'testing' | 'stopping';

export type TaskStatus = 'done' | 'failed' | 'needs' | 'scheduled' | 'starting' | 'running' | TaskWork | 'paused' | 'nothing' | 'stopped';

/** It is on the go: nothing new can be started until that is over. */
const LIVE: ReadonlySet<TaskStatus> = new Set<TaskStatus>(['starting', 'running', 'making', 'changing', 'testing', 'stopping']);
export const isLiveStatus = (status: TaskStatus): boolean => LIVE.has(status);

/** Give the same next step from the task and the list, even when a refresh changes its status. */
export function switchRefusal(error: unknown, t: TranslateFn): string | null {
    switch (refusalCode(error)) {
        case 'cowork_pause_changed': return t('cowork_routines.home.changed', 'The status changed. Open the assignment to check what it needs.');
        case 'cowork_time_passed': return t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.');
        case 'cowork_waits_for_steps': return t('cowork_routines.home.needs_review', 'Open the assignment and approve its steps before resuming.');
        case 'mail_not_connected': return t('cowork_routines.home.reconnect', 'Reconnect the mailbox in Settings before resuming.');
        default: return null;
    }
}

type StatusItem = Pick<CoworkItem, 'id' | 'isActive' | 'lastStatus' | 'lastRunAt' | 'nextRunAt' | 'runCount' | 'currentRunStartedAt' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'setup' | 'planId'>
    & Partial<Pick<CoworkItem, 'running' | 'inactiveReason' | 'planJob'>>;

export interface TaskStatusFacts {
    /** What is done with its steps now, where the screen knows more than the item says; or that it is being stopped. */
    work?: TaskWork | null;
    /** The steps on screen wait for its owner, also while the card that says so is not read yet. */
    waits?: boolean;
    /** The outcome code of its newest finished run (GET /api/cowork/home `outcomes`). */
    outcome?: string | null;
}

const FAILED_RUN = new Set(['error', 'failed', 'needs_reauth', 'incomplete', 'timeout', 'cancelled']);
/** Its last run failed, whatever the reason but a sign-in. */
export const runStatusFailed = (status: string | null | undefined): boolean => status !== 'needs_reauth' && FAILED_RUN.has(status ?? '');
const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);

/** It waits for its owner before it is on (again): their first look, a time, a higher limit. */
const WAITING_OFF = new Set(['review', 'choose_time', 'budget']);
/** Switched off by the server because it cannot run: an app has to be signed in to again. */
const STOPPED_OFF = new Set(['sign_in']);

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

/** Its owner switched it off. An older server does not say who did: then it counts where it would start by itself. */
export function pausedByOwner(item: StatusItem): boolean {
    if (item.isActive !== false) return false;
    return item.inactiveReason ? item.inactiveReason === 'owner' : startsByItself(item);
}

/** Its one start is still to come: on, with a moment that has not passed. */
function startToCome(item: StatusItem): boolean {
    return item.isActive !== false && !!item.nextRunAt && Date.parse(item.nextRunAt) > Date.now();
}

/** Where its own runs leave it, when nothing else decides. */
function fromLastRun(item: StatusItem, outcome: string | null | undefined): TaskStatus {
    if (waitingForFirstRun(item)) return 'starting';
    if (item.isActive !== false && (startsByItself(item) || startToCome(item))) return 'scheduled';
    if (!item.lastRunAt && !item.runCount) return 'scheduled';
    if (endedByOwner(item.lastStatus)) return 'stopped';
    if (item.lastStatus === 'success') return outcome === 'nothing_to_do' ? 'nothing' : 'done';
    return item.inactiveReason === 'ended' ? 'done' : 'scheduled';
}

/** Why the server switched it off, when it did. */
const offReason = (item: StatusItem): string => (item.isActive === false ? item.inactiveReason ?? '' : '');

const asksOwner = (item: StatusItem, waits: boolean | undefined): boolean =>
    waits === true || WAITING_RUN.has(item.lastStatus ?? '') || waitsForSteps(item) || WAITING_OFF.has(offReason(item));

/** What the server's job does with the steps now; null when it is over. */
function workOfJob(job: Pick<PlanJob, 'status' | 'kind' | 'phase'> | null | undefined): TaskWork | null {
    if (!isMaking(job)) return null;
    if (job?.kind === 'change') return 'changing';
    return job?.phase === 'trying' ? 'testing' : 'making';
}

export function taskStatus(item: StatusItem, cards: readonly StatusCard[] = [], facts: TaskStatusFacts = {}): TaskStatus {
    const work = facts.work ?? workOfJob(item.planJob);
    if (work) return work;
    if (isRunning(item)) return 'running';
    const block = blockOf(item.id, cards);
    if (block === 'paused' || block === 'failed') return block;
    if (FAILED_RUN.has(item.lastStatus ?? '') || STOPPED_OFF.has(offReason(item))) return 'failed';
    if (pausedByOwner(item)) return 'paused';
    if (block === 'needs' || asksOwner(item, facts.waits)) return 'needs';
    return fromLastRun(item, facts.outcome);
}

const WORDS: Readonly<Record<TaskStatus, readonly [string, string]>> = {
    done: ['cowork_home.status.done', 'Done'],
    failed: ['cowork_home.status.failed', 'Failed'],
    needs: ['cowork_home.status.needs', 'Needs you'],
    scheduled: ['cowork_home_flow.status.on', 'On'],
    running: ['cowork_home.status.running', 'Running'],
    starting: ['cowork_task.status.starting', 'Starting'],
    making: ['cowork_task.status.making', 'Making the steps'],
    changing: ['cowork_task.status.changing', 'Working on a change'],
    stopping: ['cowork_task.status.stopping', 'Stopping'],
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
