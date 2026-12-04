/**
 * The one status word of a task, everywhere the phone shows it: the port of the web's
 * `components/cowork/coworkTaskStatus.ts` (pinned by taskStatus.lockstep.test.ts), with the cards of "Needs you"
 * reduced to what the status reads of them (`statusCardOf`, the kind of the web's `needCards`).
 *
 * Also why a task is off, as one sentence, and whether Pause/Resume applies (the web's `switchedOff` moment and
 * `canSwitch` in task/TaskQuickActions.tsx): a task the server switched off waits for its owner in another way than
 * a pause, so it never reads as "Paused" with Resume.
 */

import type { TranslateFn } from '@/core/i18n';

import { endedByOwner, isMaking, isRunning, oneOffRan, startsByItself, waitingForFirstRun, waitsForSteps } from './taskState';
import type { CoworkNeed, CoworkSchedule } from './types';

export type TaskWork = 'making' | 'changing' | 'testing' | 'stopping';
export type TaskStatus = 'done' | 'failed' | 'needs' | 'scheduled' | 'starting' | 'running' | TaskWork | 'paused' | 'nothing' | 'stopped';

/** The web's card kinds (coworkNeedsModel.ts NeedCardKind). */
export type NeedCardKind = 'check' | 'first_test' | 'fix' | 'setup' | 'repair' | 'change' | 'sign_in' | 'send' | 'review' | 'hand_off' | 'invitation';

/** Which status a card gives its task: a problem (Failed) or a question (Needs you). */
export const BLOCKS: Readonly<Record<NeedCardKind, 'failed' | 'needs'>> = {
    fix: 'failed', repair: 'failed', sign_in: 'failed',
    change: 'needs', check: 'needs', first_test: 'needs', setup: 'needs', send: 'needs', review: 'needs', hand_off: 'needs', invitation: 'needs',
};

export interface StatusCard {
    itemId: string;
    kind: NeedCardKind;
    connection?: { canResume: boolean } | null;
}

/** A plan that waits: steps that are gone, cannot run or failed their test are a fix; otherwise they wait to be checked. */
function planKind(need: CoworkNeed): NeedCardKind {
    if (need.stale && need.plan !== 'gone') return 'check';
    if (need.plan === 'gone' || need.plan === 'blocked' || need.tried === 'failed') return 'fix';
    return 'check';
}

const KIND_OF: Readonly<Record<string, NeedCardKind>> = {
    decision: 'send', review: 'review', sign_in: 'sign_in', incomplete: 'fix', ai_failed: 'fix', failed: 'fix', setup: 'setup',
};

/** What a "Needs you" entry is as a card, as far as a status reads it. */
export function statusCardOf(need: CoworkNeed): StatusCard {
    const base = { itemId: need.itemId, connection: need.connection ?? null };
    if (need.kind === 'repair') {
        if (!need.repair) return { ...base, kind: 'fix' };
        return { ...base, kind: need.repair.reasonCode === 'owner_request' ? 'change' : 'repair' };
    }
    return { ...base, kind: KIND_OF[need.kind] ?? planKind(need) };
}

const LIVE: ReadonlySet<TaskStatus> = new Set<TaskStatus>(['starting', 'running', 'making', 'changing', 'testing', 'stopping']);
export const isLiveStatus = (status: TaskStatus): boolean => LIVE.has(status);

const FAILED_RUN = new Set(['error', 'failed', 'needs_reauth', 'incomplete', 'timeout', 'cancelled']);
const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);
const WAITING_OFF = new Set(['review', 'choose_time', 'budget']);
const STOPPED_OFF = new Set(['sign_in']);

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
export function pausedByOwner(item: CoworkSchedule): boolean {
    if (item.isActive !== false) return false;
    return item.inactiveReason ? item.inactiveReason === 'owner' : startsByItself(item);
}

function startToCome(item: CoworkSchedule): boolean {
    return item.isActive !== false && !!item.nextRunAt && Date.parse(item.nextRunAt) > Date.now();
}

function fromLastRun(item: CoworkSchedule, outcome: string | null | undefined): TaskStatus {
    if (waitingForFirstRun(item)) return 'starting';
    if (item.isActive !== false && (startsByItself(item) || startToCome(item))) return 'scheduled';
    if (!item.lastRunAt && !item.runCount) return 'scheduled';
    if (endedByOwner(item.lastStatus)) return 'stopped';
    if (item.lastStatus === 'success') return outcome === 'nothing_to_do' ? 'nothing' : 'done';
    return item.inactiveReason === 'ended' ? 'done' : 'scheduled';
}

const offReason = (item: CoworkSchedule): string => (item.isActive === false ? (item.inactiveReason ?? '') : '');

const asksOwner = (item: CoworkSchedule): boolean =>
    WAITING_RUN.has(item.lastStatus ?? '') || waitsForSteps(item) || WAITING_OFF.has(offReason(item));

function workOfJob(job: CoworkSchedule['planJob']): TaskWork | null {
    if (!isMaking(job)) return null;
    if (job?.kind === 'change') return 'changing';
    return job?.phase === 'trying' ? 'testing' : 'making';
}

/**
 * `work` is what this screen knows more than the item says (that it is being stopped); `outcome` how its newest
 * finished run ended (GET /api/cowork/home `outcomes`), so a run with nothing to do reads as such.
 */
export function taskStatus(item: CoworkSchedule, cards: readonly StatusCard[] = [], work: TaskWork | null = null, outcome: string | null = null): TaskStatus {
    const doing = work ?? workOfJob(item.planJob);
    if (doing) return doing;
    if (isRunning(item)) return 'running';
    const block = blockOf(item.id, cards);
    if (block === 'paused' || block === 'failed') return block;
    if (FAILED_RUN.has(item.lastStatus ?? '') || STOPPED_OFF.has(offReason(item))) return 'failed';
    if (pausedByOwner(item)) return 'paused';
    if (block === 'needs' || asksOwner(item)) return 'needs';
    return fromLastRun(item, outcome);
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

export function taskStatusLabel(status: TaskStatus, t: TranslateFn): string {
    const [key, en] = WORDS[status];
    return t(key, en);
}

/** The badge tone of a status. */
export function taskStatusTone(status: TaskStatus): 'success' | 'error' | 'warning' | 'info' | 'neutral' {
    if (status === 'failed') return 'error';
    if (status === 'needs') return 'warning';
    if (status === 'scheduled' || status === 'done') return 'success';
    if (isLiveStatus(status)) return 'info';
    return 'neutral';
}

/** Pause/Resume applies: it is on and has something left to pause, or its owner (not the server) switched it off. */
export function canSwitch(item: CoworkSchedule): boolean {
    if (item.isActive !== false) return !oneOffRan(item);
    return item.inactiveReason !== 'ended' && item.inactiveReason !== 'choose_time' && item.inactiveReason !== 'review';
}

const OFF: Readonly<Record<string, readonly [string, string]>> = {
    choose_time: ['cowork_task.moment.choose_time', 'Choose when it runs. Until then it waits.'],
    budget: ['cowork_task.moment.budget', 'It stopped: its spending limit for this month is used up.'],
    review: ['mobile.cowork.off_review', 'It waits for your first look before it runs by itself.'],
    sign_in: ['mobile.cowork.off_sign_in', 'An app needs you to sign in again. It switched itself off until then.'],
    ended: ['mobile.cowork.off_ended', 'Its one run is over.'],
};

/** Why it is off, as a sentence; null while it is on. */
export function offSentence(item: CoworkSchedule, t: TranslateFn): string | null {
    if (item.isActive !== false) return null;
    const words = item.inactiveReason ? OFF[item.inactiveReason] : undefined;
    if (words) return t(words[0], words[1]);
    return pausedByOwner(item)
        ? t('cowork_task.moment.paused', 'Paused. Nothing runs until you resume it.')
        : t('mobile.cowork.off_plain', 'It is off.');
}
