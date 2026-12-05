/**
 * The sentences around a test and an approval of a task's steps: how a test ended (the web's task/tryVerdict.ts and
 * the Steps view's tested line) and what an approval did (task/actionWords.ts approvedWords, without the clock words
 * the phone does not show there).
 */

import type { TranslateFn } from '@/core/i18n';

import type { PlanState, PlanTryState } from './planTypes';
import { startsByItself } from './taskState';
import type { CoworkSchedule } from './types';

/** The step a test stopped at, if any. */
export function stoppedAt(state: PlanTryState) {
    return state.steps.find((s) => s.status === 'failed' || s.status === 'error');
}

/** The steps' own record of a test of exactly them, once it is closed. */
function keptVerdict(plan: PlanState | undefined) {
    return plan?.tried?.current && plan.tried.status !== 'running' ? plan.tried : null;
}

export function testFailed(plan: PlanState | undefined, state: PlanTryState): boolean {
    const kept = keptVerdict(plan);
    return kept ? kept.status === 'failed' : !!state.error || !!stoppedAt(state);
}

/** How a test that just ended went, in one line. */
export function testEndedLine(plan: PlanState | undefined, state: PlanTryState, t: TranslateFn): { line: string; ok: boolean } {
    if (!testFailed(plan, state)) {
        return { line: t('cowork_task.steps.test_passed', 'Tested just now on your real data. Nothing was changed or sent.'), ok: true };
    }
    const step = stoppedAt(state)?.title;
    return {
        line: step
            ? t('cowork_task.orb.test_failed_at', 'The test stopped at “{step}”. Nothing was changed or sent.', { step })
            : t('cowork_task.steps.test_failed', 'The test stopped at a step. Nothing was changed or sent.'),
        ok: false,
    };
}

/** What an approval did, as the toast says it. */
export function approvedWords(activation: PlanState['activation'], item: CoworkSchedule | null | undefined, t: TranslateFn): string {
    if (activation === 'choose_time') return t('cowork_task.talk.approved_choose_time', 'Approved. Choose when it runs; until then it waits.');
    if (activation === 'paused') return t('cowork_task.talk.approved_paused', 'Approved. It is still paused: resume it when it may run.');
    if (item && startsByItself(item)) {
        return item.triggerKind !== 'schedule'
            ? t('cowork_task.talk.approved_event', 'Approved. It starts by itself from now on.')
            : t('cowork_task.talk.approved_by_itself', 'Approved. It runs by itself from now on.');
    }
    return t('cowork_task.talk.approved', 'Approved. Run it whenever you like.');
}
