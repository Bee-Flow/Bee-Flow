/**
 * Everything an opened assignment reads (./CoworkTaskView.tsx): its steps, its runs, what waits for its owner, and what
 * follows from them: is something on the go, what holds it back, its status.
 */
import { useMemo } from 'react';
import { dueFirstRun } from '@/utils/coworkTaskState';
import { BLOCKS, type NeedCardData } from '../coworkNeedsModel';
import { taskStatus } from '../coworkTaskStatus';
import useCoworkNeedCards from '../useCoworkNeedCards';
import type { HeldBy } from './CoworkTaskHeader';
import { latestRunOf, liveRunOf, taskModeOf } from './coworkTaskModel';
import { useCoworkPlanQuery, useCoworkPlanTry } from '@/api/queries/coworkPlan';
import { useCoworkRunsQuery } from '@/api/queries/coworkReads';
import useCoworkPlanMaker from '@/hooks/useCoworkPlanMaker';
import type { CoworkItem } from '@/api/cowork.types';

/** The cards that hold the task back: a hand-off or an invitation asks about another task's work, and does not. */
const holding = (cards: readonly NeedCardData[]): NeedCardData[] => cards.filter((c) => c.kind !== 'hand_off' && c.kind !== 'invitation' && !!BLOCKS[c.kind]);

/** What holds it back from running for real now: something on the go, its steps' approval or first test, or a problem. */
function heldByOf(live: boolean, cards: readonly NeedCardData[]): HeldBy {
    if (live) return 'live';
    const held = holding(cards);
    if (held.length === 0) return null;
    if (held.some((c) => BLOCKS[c.kind] === 'failed')) return 'problem';
    if (held.some((c) => c.kind === 'check')) return 'approval';
    return held.some((c) => c.kind === 'first_test') ? 'test' : 'problem';
}

/** Everything the opened task reads, and what follows from it. */
export default function useTaskFacts(item: CoworkItem) {
    const plan = useCoworkPlanQuery(item.id).data;
    // Read the runs again when a run starts or ends (the task itself is read again while it runs).
    const runHistory = useCoworkRunsQuery(item.id, item.runCount * 2 + (item.lastStatus === 'running' ? 1 : 0));
    const runs = runHistory.data?.runs;
    const maker = useCoworkPlanMaker(item.id);
    const tryOut = useCoworkPlanTry(item.id);
    const items = useMemo(() => [item], [item]);
    const fingerprint = plan?.draft?.fingerprint;
    const all = useCoworkNeedCards(items);
    const cards = useMemo(() => all.filter((c) => c.itemId === item.id).map((c) => (c.kind === 'check' && fingerprint ? { ...c, fingerprint } : c)), [all, item.id, fingerprint]);
    const liveRun = liveRunOf(runs);
    const startingTest = tryOut.start.isPending || (!!tryOut.started && !tryOut.state && !tryOut.error);
    const testing = maker.making.running || startingTest || (!!tryOut.state && !tryOut.state.done);
    const status = taskStatus(item, cards, { testing });
    const firstRun = status === 'running' && dueFirstRun(item);
    const live = testing || status === 'running' || !!liveRun;
    return {
        plan, runHistory, runs: runs ?? [], maker, tryOut, startingTest, cards, liveRun, latest: latestRunOf(runs), live,
        mode: taskModeOf(item, plan),
        blocked: holding(cards).length > 0, firstRun,
        heldBy: heldByOf(live, cards),
        status,
    };
}

export type Facts = ReturnType<typeof useTaskFacts>;
