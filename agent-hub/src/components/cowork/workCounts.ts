/**
 * What waits for the member and what Bee is doing now (proposal 5.9, REDESIGN-DECISIONS "Compact menu"): the number on
 * the bell and on the Cowork place is everything in "Waiting for you": Cowork's own questions and checks, and the
 * approvals that wait on this person (there is no Approvals place any more; /app/approvals keeps working). "n running"
 * is the assignments on the go, the ones whose steps are being made included.
 *
 * A Cowork message that waits to be sent IS an approval (a plan run's approval step), so it is counted once: the
 * larger of the two numbers. Read from the same queries as the Cowork page, the drawer and the old Approvals row, so
 * they always agree, and an approval anywhere (which reads 'cowork' and 'shell/approvals' again) clears all of them.
 *
 * The sidebar reads `useWorkCounts()` (components/shell/Sidebar.types2.ts); nothing here renders.
 */
import { useApprovalsNavQuery } from '@/api/queries/shellReads';
import type { CoworkItem } from '@/api/cowork.types';
import type { NeedCardData } from './coworkNeedsModel';
import useCoworkList from './useCoworkList';
import useCoworkNeedCards from './useCoworkNeedCards';
import { isMaking, isRunning } from '@/api/coworkState';
import { waitingCount } from './assignments/assignmentModel';

interface WorkCounts {
    /** Everything that waits for the member: the bell's number and the Cowork place's number. */
    waiting: number;
    /** Assignments Bee is working on now (running one, or making its steps): the sidebar's "n running" line. */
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

/** The Approvals page (the list, and one approval under it): the address every approval notification carries. */
export const APPROVALS_PATH = '/app/approvals';

/**
 * The reads behind the counts: the assignments, their cards, the approvals that wait on this person.
 * `hasApprovals`: this person is part of an approval, waiting or decided. The decided ones are a record people go
 * looking for, so Cowork and the bell keep a way to the Approvals page while nothing waits.
 */
export function useWork() {
    const list = useCoworkList();
    const items = list.data?.items ?? NO_ITEMS;
    const cards = useCoworkNeedCards(items);
    const approvals = useApprovalsNavQuery(true, false).data;
    const waiting = waitingOf(cards, approvals?.pendingCount ?? 0);
    return { list, items, cards, waiting, running: items.filter((item) => isRunning(item) || isMaking(item.planJob)), hasApprovals: approvals?.hasApprovals ?? false };
}

/** The numbers on the sidebar's Cowork place and its "n running" line. */
export function useWorkCounts(): WorkCounts {
    const { waiting, running } = useWork();
    return { waiting: waiting.total, running: running.length };
}
