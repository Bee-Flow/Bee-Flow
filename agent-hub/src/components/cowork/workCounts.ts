/**
 * What waits for the member and what Bee is doing now (proposal 5.9, REDESIGN-DECISIONS "Compact menu"): the number on
 * the bell and on the Cowork place is everything in "Waiting for you": Cowork's own questions and checks, and the
 * approvals that wait on this person (there is no Approvals place any more; /app/approvals keeps working). "n running"
 * is the assignments on the go.
 *
 * A Cowork message that waits to be sent IS an approval (a plan run's approval step), so it is counted once: the
 * larger of the two numbers. Read from the same queries as the Cowork page, the drawer and the old Approvals row, so
 * they always agree, and an approval anywhere (which reads 'cowork' and 'shell/approvals' again) clears all of them.
 *
 * For the shell group: `useWorkCounts()` in the sidebar; nothing here renders.
 */
import { useApprovalsNavQuery } from '@/api/queries/shellReads';
import type { CoworkItem } from '@/api/cowork.types';
import type { NeedCardData } from './coworkNeedsModel';
import useCoworkList from './useCoworkList';
import useCoworkNeedCards from './useCoworkNeedCards';
import { isRunning, waitingCount } from './assignments/assignmentModel';

export interface WorkCounts {
    /** Everything that waits for the member: the bell's number and the Cowork place's number. */
    waiting: number;
    /** Assignments Bee is running now: the sidebar's "n running" line. */
    running: number;
}

/** The total that waits, and the approvals that are not one of Cowork's own messages (they open under Approvals). */
export function waitingOf(cards: readonly NeedCardData[], approvalsPending: number): { total: number; otherApprovals: number } {
    const sends = cards.filter((c) => c.kind === 'send').length;
    const own = waitingCount(cards.filter((c) => c.kind !== 'send'));
    const approvals = Math.max(sends, approvalsPending);
    return { total: own + approvals, otherApprovals: approvals - sends };
}

const NO_ITEMS: CoworkItem[] = [];

/** The reads behind the counts: the assignments, their cards, the approvals that wait on this person. */
export function useWork() {
    const items = useCoworkList().data?.items ?? NO_ITEMS;
    const cards = useCoworkNeedCards(items);
    const approvals = useApprovalsNavQuery(true, false).data?.pendingCount ?? 0;
    const waiting = waitingOf(cards, approvals);
    return { items, cards, waiting, running: items.filter(isRunning) };
}

/** @public For the sidebar (shell group): the numbers on the Cowork place and the "n running" line. */
export function useWorkCounts(): WorkCounts {
    const { waiting, running } = useWork();
    return { waiting: waiting.total, running: running.length };
}
