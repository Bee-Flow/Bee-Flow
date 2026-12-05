/**
 * The one status word of a task, everywhere the phone shows it: the web's own
 * `components/cowork/coworkTaskStatus.ts` (generated into ../mirror, run by taskStatus.lockstep.test.ts), with the cards of "Needs you"
 * reduced to what the status reads of them (`statusCardOf`, the kind of the web's `needCards`).
 *
 * Also why a task is off, as one sentence, and whether Pause/Resume applies (the web's `switchedOff` moment and
 * `canSwitch` in task/TaskQuickActions.tsx): a task the server switched off waits for its owner in another way than
 * a pause, so it never reads as "Paused" with Resume.
 */

import type { TranslateFn } from '@/core/i18n';

import type { NeedCardData, NeedCardKind } from './needCards';
import { oneOffRan } from './taskState';
import type { CoworkNeed, CoworkSchedule } from './types';
import { isLiveStatus, pausedByOwner, taskStatus as taskStatusOf, type TaskStatus, type TaskWork } from '../mirror/coworkTaskStatus';

export type { TaskStatus, TaskWork } from '../mirror/coworkTaskStatus';
export { isLiveStatus, pausedByOwner, taskStatusLabel } from '../mirror/coworkTaskStatus';
export { BLOCKS, type NeedCardKind } from './needCards';

export type StatusCard = NeedCardData;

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

/**
 * `work` is what this screen knows more than the item says (that it is being stopped); `outcome` how its newest
 * finished run ended (GET /api/cowork/home `outcomes`), so a run with nothing to do reads as such.
 */
export function taskStatus(item: CoworkSchedule, cards: readonly StatusCard[] = [], work: TaskWork | null = null, outcome: string | null = null): TaskStatus {
    return taskStatusOf(item, cards, { work, outcome });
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
