/**
 * The words and numbers of the Cowork library (./CoworkLibrary.tsx), pure: which assignments a filter shows, the one
 * status pill a row carries, "step n of m" of a run that is on the go, and the counts the shell shows on the bell and
 * on the Cowork place (../workCounts.ts). Cowork items are "assignments" in the member's words; the server still calls
 * them schedules or tasks.
 */
import { taskStatus, type TaskStatus } from '../coworkTaskStatus';
import type { NeedCardData } from '../coworkNeedsModel';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanTryStep } from '@/api/coworkPlan.types';

export type AssignmentFilter = 'all' | 'on' | 'paused' | 'attention';

/** The pill a row shows: the shared StatusPill vocabulary (ui/StatusPill.tsx). */
export type AssignmentPill = 'running' | 'waiting' | 'done' | 'failed' | 'paused' | 'draft';

const PILL: Readonly<Record<TaskStatus, AssignmentPill>> = {
    running: 'running',
    testing: 'running',
    needs: 'waiting',
    failed: 'failed',
    paused: 'paused',
    done: 'done',
    nothing: 'done',
    stopped: 'draft',
    scheduled: 'draft',
};

/** The pill of one status; "Scheduled" reads as the quiet draft dot with the word of its own. */
export const pillOf = (status: TaskStatus): AssignmentPill => PILL[status];

/** Whether a status asks for its owner: a question or a problem. */
const needsAttention = (status: TaskStatus): boolean => status === 'needs' || status === 'failed';

type StatusInput = Parameters<typeof taskStatus>[0];

/** The status of every assignment, once, for the filters and the rows. */
export function statusesOf(items: readonly StatusInput[], cards: readonly NeedCardData[], outcomes: Record<string, string> = {}): Map<string, TaskStatus> {
    return new Map(items.map((item) => [item.id, taskStatus(item, cards, { outcome: outcomes[item.id] })]));
}

/** The assignments a filter keeps. "On" is everything that is not paused; "Needs attention" what waits or failed. */
export function filterAssignments<T extends Pick<CoworkItem, 'id'>>(items: readonly T[], filter: AssignmentFilter, statuses: ReadonlyMap<string, TaskStatus>): T[] {
    if (filter === 'all') return [...items];
    return items.filter((item) => {
        const status = statuses.get(item.id) ?? 'scheduled';
        if (filter === 'paused') return status === 'paused';
        if (filter === 'attention') return needsAttention(status);
        return status !== 'paused';
    });
}

/** "Step 2 of 4" of a run that follows fixed steps: the step that runs now, else the first that has not finished. */
export function runningStep(steps: ReadonlyArray<Pick<PlanTryStep, 'status'>> | null | undefined): { step: number; total: number } | null {
    if (!steps || steps.length === 0) return null;
    const running = steps.findIndex((s) => s.status === 'running');
    const at = running >= 0 ? running : steps.findIndex((s) => s.status === 'pending');
    if (at < 0) return null;
    return { step: at + 1, total: steps.length };
}

/** How many things wait for the member in Cowork: the bell's number and the Cowork place's number. */
export const waitingCount = (cards: readonly NeedCardData[]): number => new Set(cards.map((c) => c.key)).size;

/** A run of it is on the go now. */
export const isRunning = (item: Pick<CoworkItem, 'lastStatus' | 'currentRunStartedAt'>): boolean => item.lastStatus === 'running' || !!item.currentRunStartedAt;
