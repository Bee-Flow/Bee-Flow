/**
 * A task's target to track (GET /api/cowork/:id/goal, server usecases/coworkGoals.mts): one sentence of what it should
 * achieve, the check Cowork drafts to count it after every run (it only ever reads, and counts nothing until its owner
 * approves it), what Bee said about the check when it drafted it, and the latest count. Ports of the web's
 * `coworkGoalModel.ts` (goalCountText) and the lines of `task/TaskSetTarget.tsx` (targetLine, checkLine, checkWordsOf),
 * pinned by target.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

export interface GoalCount {
    met: number | null;
    total: number | null;
    period: string | null;
}

export interface CoworkGoal {
    sentence: string;
    targetPercent: number;
    check: { readsOnly: boolean; fingerprint: string; steps: { id: string; title: string }[] } | null;
    /** What Bee said about the check when it drafted it: what it counts, and what of the target it cannot count. */
    checkSummary: string | null;
    approved: { fingerprint: string } | null;
    /** The check of the moment is exactly the approved one. */
    upToDate: boolean;
    count: GoalCount | null;
}

/** "46 of 49 this week"; "not measured yet" before a first count. */
export function goalCountText(count: GoalCount | null | undefined, t: TranslateFn): string {
    if (!count || count.met === null || count.total === null) return t('cowork_goals.not_measured', 'not measured yet');
    const numbers = t('cowork_goals.count', '{met} of {total}', { met: count.met, total: count.total });
    return count.period ? `${numbers} ${count.period}` : numbers;
}

/** "Target: Every supplier mail answered within two working days · 46 of 49 this week"; null without a target. */
export function targetLine(goal: CoworkGoal | null | undefined, t: TranslateFn): string | null {
    if (!goal) return null;
    return t('cowork_task.target.line', 'Target: {sentence} · {count}', { sentence: goal.sentence, count: goalCountText(goal.count, t) });
}

/** Where the check stands, in one line. */
export function checkLine(goal: CoworkGoal, t: TranslateFn): string {
    if (!goal.check) return t('cowork_task.goal.no_check', 'Cowork drafts the check that counts it. Nothing is counted until you approve it.');
    if (!goal.check.readsOnly) return t('cowork_task.target.check_not_reads', 'This check would change something, so it cannot be approved. Change the target.');
    if (goal.approved && goal.upToDate) return t('cowork_task.goal.checked', 'The check runs after every run. It only reads, it never changes anything.');
    return t('cowork_task.goal.check_waits', 'The check is ready. It only reads, it never changes anything. Approve it to start counting.');
}

/**
 * What Bee said about the check when it drafted it (kept by the server only as plain sentences). Said while the check
 * waits for a yes; null without a check, words or once the check is the approved one.
 */
export function checkWordsOf(goal: CoworkGoal | null | undefined): string | null {
    if (!goal?.check || (goal.approved && goal.upToDate)) return null;
    return goal.checkSummary?.trim() || null;
}

/** The check can be approved: there is one, it only reads, and it is not the approved one already. */
export function canApproveCheck(goal: CoworkGoal): boolean {
    return !!goal.check && goal.check.readsOnly && !(goal.approved && goal.upToDate);
}

/** A target with no target percent of its own counts every case (the web's default). */
export const DEFAULT_TARGET_PERCENT = 100;
