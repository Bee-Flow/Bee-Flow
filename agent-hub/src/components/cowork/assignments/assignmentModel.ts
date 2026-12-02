/**
 * The words and numbers of the Cowork library (./CoworkLibrary.tsx), pure: which assignments a filter shows, "step n of
 * m" of a run that is on the go, and the counts the shell shows on the bell and on the Cowork place (../workCounts.ts).
 * The status of a row is the one vocabulary of ../coworkTaskStatus.ts. Cowork items are "assignments" in the member's
 * words; the server still calls them schedules or tasks.
 */
import { waitsForSteps } from '@/utils/coworkTaskState';
import { isLiveStatus, startsByItself, taskStatus, type TaskStatus } from '../coworkTaskStatus';
import type { NeedCardData } from '../coworkNeedsModel';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanTryStep } from '@/api/coworkPlan.types';

export type AssignmentFilter = 'all' | 'on' | 'paused' | 'finished';

type StatusInput = Parameters<typeof taskStatus>[0];

/** The status of every assignment, once, for the filters and the rows. */
export function statusesOf(items: readonly StatusInput[], cards: readonly NeedCardData[], outcomes: Record<string, string> = {}): Map<string, TaskStatus> {
    return new Map(items.map((item) => [item.id, taskStatus(item, cards, { outcome: outcomes[item.id] })]));
}

type FilterItem = Pick<CoworkItem, 'id' | 'isActive' | 'repeatInterval' | 'daysOfWeek' | 'triggerKind' | 'nextRunAt' | 'inactiveReason' | 'setup' | 'planId' | 'lastRunAt' | 'runCount'>;

/** It never ran and waits for its owner's first yes, or could not be set up: nothing of it happens by itself yet. */
const notStartedYet = (item: FilterItem, status: TaskStatus): boolean =>
    waitsForSteps(item) || ((status === 'needs' || status === 'failed') && !item.lastRunAt && !item.runCount);

/** It does its work (again) by itself: on the go, on a clock that repeats, on an event, or at its one moment to come. */
function isOn(item: FilterItem, status: TaskStatus): boolean {
    if (isLiveStatus(status)) return true;
    if (item.isActive === false || notStartedYet(item, status)) return false;
    return startsByItself(item) || (!!item.nextRunAt && Date.parse(item.nextRunAt) > Date.now());
}

/** Its one run is over and nothing of it waits: it will not start again by itself. */
const isFinished = (status: TaskStatus): boolean => status === 'done' || status === 'nothing' || status === 'stopped';

/** The assignments a filter keeps: On is what will still do something, Finished what did its one job. */
export function filterAssignments<T extends FilterItem>(items: readonly T[], filter: AssignmentFilter, statuses: ReadonlyMap<string, TaskStatus>): T[] {
    if (filter === 'all') return [...items];
    return items.filter((item) => {
        const status = statuses.get(item.id) ?? 'scheduled';
        if (filter === 'paused') return status === 'paused';
        return filter === 'finished' ? isFinished(status) : isOn(item, status);
    });
}

/**
 * The assignments a card under "Needs you" already shows, so the list does not show them a second time. One that is on
 * the go stays in the list: there it says what it does now, and can be stopped.
 */
export function shownAsCard(items: readonly Pick<CoworkItem, 'id'>[], cards: readonly NeedCardData[], statuses: ReadonlyMap<string, TaskStatus>): Set<string> {
    const withCard = new Set(cards.map((card) => card.itemId));
    return new Set(items.map(({ id }) => id).filter((id) => {
        const status = statuses.get(id);
        return withCard.has(id) && (status === 'needs' || status === 'failed');
    }));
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
