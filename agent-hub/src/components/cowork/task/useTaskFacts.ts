/**
 * Everything an opened assignment reads (./CoworkTaskView.tsx): its steps, its runs, what waits for its owner, and what
 * follows from them: is something on the go, what holds it back, its status. What it says about that is ./taskMoment.ts.
 */
import { useCallback, useMemo, useState } from 'react';
import { isMaking, isRunning, isTesting } from '@/api/coworkState';
import { useCoworkPlanQuery, useCoworkPlanTry, useCoworkPlanTryResult, useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { useCoworkRunsQuery } from '@/api/queries/coworkReads';
import useCoworkPlanMaker from '@/hooks/useCoworkPlanMaker';
import { dueFirstRun } from '@/utils/coworkTaskState';
import type { CoworkItem, CoworkRun } from '@/api/cowork.types';
import type { PlanState, PlanTryState } from '@/api/coworkPlan.types';
import { aboutLastRun, BLOCKS, type NeedCardData } from '../coworkNeedsModel';
import { taskStatus, type TaskWork } from '../coworkTaskStatus';
import { useStopping } from '../stopping';
import useCoworkNeedCards from '../useCoworkNeedCards';
import type { HeldBy } from './CoworkTaskHeader';
import { latestRunOf, liveRunOf, runFailed, taskModeOf } from './coworkTaskModel';
import { stepsNotMade, type LiveKind, type MomentFacts } from './taskMoment';
import { problemStepId } from './traceModel';
import { useOnce } from './useOnce';

/**
 * The cards that hold the task back: not a hand-off or an invitation (they ask about another task's work), nor a change
 * that waits for a yes (until then the approved steps go on as they are).
 */
const ASIDE: ReadonlySet<NeedCardData['kind']> = new Set<NeedCardData['kind']>(['hand_off', 'invitation', 'change']);
const holding = (cards: readonly NeedCardData[]): NeedCardData[] => cards.filter((c) => !ASIDE.has(c.kind) && !!BLOCKS[c.kind]);

/** Its first steps wait: for a yes, or for a test before that. Known from the steps themselves, not only from a card. */
const firstApproval = (plan: PlanState | undefined): boolean => !!plan?.draft && !plan.upToDate && !plan.approved;

/** What holds it back from running now: something on the go, its steps' approval or first test, or a problem. */
function heldByOf({ item, live, cards, plan, planFailed }: { item: CoworkItem; live: LiveKind | null; cards: readonly NeedCardData[]; plan?: PlanState; planFailed: boolean }): HeldBy {
    if (live) return live === 'starting' ? 'starting' : 'live';
    if (planFailed && !plan) return 'unknown';
    const held = holding(cards).filter((c) => !aboutLastRun(c));
    if (held.some((c) => BLOCKS[c.kind] === 'failed')) return 'problem';
    if (held.some((c) => c.stale)) return 'stale';
    if (held.some((c) => c.kind === 'first_test')) return 'test';
    if (held.some((c) => c.kind === 'check')) return 'approval';
    if (stepsNotMade(item, plan)) return 'unmade';
    if (firstApproval(plan)) return plan?.tried?.blocksApproval ? 'test' : 'approval';
    return held.length > 0 ? 'problem' : null;
}

type Going = Record<Exclude<LiveKind, 'stopping'>, boolean>;

/** What is on the go, when something is. */
function liveKind({ making, changing, testing, running, starting }: Going): LiveKind | null {
    if (changing) return 'changing';
    if (making) return 'making';
    if (testing) return 'testing';
    if (running) return 'running';
    return starting ? 'starting' : null;
}

/** What is done with the steps now, for the status word: while they are made, the test in that is said as a test. */
function workOf({ changing, making, testing }: Pick<Going, 'changing' | 'making' | 'testing'>, { maker }: StepsWork, plan: PlanState | undefined): TaskWork | null {
    if (changing) return 'changing';
    if (making) return (maker.making.phase ?? plan?.job?.phase) === 'trying' ? 'testing' : 'making';
    return testing ? 'testing' : null;
}

/** The cards of this assignment; a check carries the fingerprint of the steps on screen, which approving sends. */
function useCardsOf(item: CoworkItem, fingerprint: string | undefined): NeedCardData[] {
    const items = useMemo(() => [item], [item]);
    const all = useCoworkNeedCards(items);
    return useMemo(() => all.filter((c) => c.itemId === item.id).map((c) => (c.kind === 'check' && fingerprint ? { ...c, fingerprint } : c)), [all, item.id, fingerprint]);
}

/** Changes as soon as anything newer than what this screen did has happened: a run, other steps, an approval, a making. */
const newsOf = (item: CoworkItem, plan: PlanState | undefined, latest: CoworkRun | null): string =>
    [latest?.id, item.runCount, plan?.draft?.fingerprint, plan?.upToDate, plan?.job?.id].join('|');

type StepsWork = { maker: ReturnType<typeof useCoworkPlanMaker>; tryOut: ReturnType<typeof useCoworkPlanTry> };

/** How what this screen did with the steps ended: the test, while nothing newer happened; the making, as it ended. */
function hereOf({ maker, tryOut }: StepsWork, seen: { test?: string; make?: string }, news: string): NonNullable<MomentFacts['here']> {
    const failed = maker.making.running ? null : maker.making.error;
    return {
        ...(seen.test === news ? { tryState: tryOut.state, testError: tryOut.error?.message ?? null } : {}),
        // A refusal leaves no making behind; one that did run is told by the making itself.
        makeError: seen.make === news ? failed : null,
        followedMaking: failed !== null,
    };
}

/** The test of the steps and the making of them, started here or anywhere else. */
function useStepsWork(item: CoworkItem, plan: PlanState | undefined, latest: CoworkRun | null) {
    const maker = useCoworkPlanMaker(item.id);
    const tryOut = useCoworkPlanTry(item.id, isTesting(plan) ? plan?.tried?.tryId ?? null : null);
    const once = useOnce();
    const news = newsOf(item, plan, latest);
    const [seen, setSeen] = useState<{ test?: string; make?: string }>({});
    const { mutateAsync } = tryOut.start;
    const startTest = useCallback(() => { setSeen((was) => ({ ...was, test: news })); once(() => mutateAsync()); }, [news, once, mutateAsync]);
    const { start } = maker;
    const replaceId = plan?.automationId ?? undefined;
    const startMaking = useCallback((fromRuns = false) => {
        setSeen({ make: news });
        return start(fromRuns, fromRuns ? undefined : replaceId);
    }, [news, start, replaceId]);
    return { maker, tryOut, here: hereOf({ maker, tryOut }, seen, news), startTest, startMaking };
}

/** The test of the steps that is on the go, whoever started it. */
function testOf({ tryOut }: StepsWork, plan: PlanState | undefined): { starting: boolean; testing: boolean } {
    const starting = tryOut.start.isPending || (!!tryOut.started && !tryOut.state && !tryOut.error);
    return { starting, testing: starting || (!!tryOut.state && !tryOut.state.done) || isTesting(plan) };
}

/** The last test of exactly the steps on screen, step by step: the one just made here, else the one that failed before. */
function useLastTest(id: string, plan: PlanState | undefined, here: PlanTryState | null | undefined): PlanTryState | null {
    const { tried } = plan ?? {};
    const failed = tried?.current === true && tried.status === 'failed';
    const kept = useCoworkPlanTryResult(id, failed ? tried.tryId ?? null : null);
    return here?.done ? here : kept;
}

/** The steps are being made, or a change of them is worked out: the server's job, or the press that starts it. */
function jobOf({ maker }: StepsWork, item: CoworkItem, plan: PlanState | undefined) {
    const job = plan?.job ?? item.planJob ?? null;
    const changing = isMaking(job) && job?.kind === 'change';
    return { job, changing, making: maker.making.running || (isMaking(job) && !changing) };
}

/** The steps wait for their owner: a first yes, or to be made again. */
const stepsWait = (plan: PlanState | undefined): boolean => firstApproval(plan) || (!!plan?.draft && plan.stale === true);

/** The runs response can arrive before the item refresh. Keep status and available actions in sync. */
function currentStatus(kind: LiveKind | null, going: ReturnType<typeof taskStatus>) {
    return kind === 'stopping' || kind === 'running' ? kind : going;
}

/** A changed plan can reuse the same step ids. Only mark the version that actually ran. */
function useTrace(id: string, plan: PlanState | undefined, live: CoworkRun | null, latest: CoworkRun | null) {
    const failed = latest?.planId && runFailed(latest) ? latest : null;
    const run = live ?? failed;
    const trace = useCoworkRunTrace(id, run?.planId ? run.id : '').data;
    return trace?.recorded && trace.runId === run?.id && plan?.upToDate && trace.planVersion === plan.approved?.version ? trace : undefined;
}

function lastProblem(live: LiveKind | null, test: PlanTryState | null | undefined, latest: CoworkRun | null, trace: ReturnType<typeof useTrace>) {
    return !live && !test && trace ? problemStepId(latest, trace.steps) : undefined;
}

/** Everything the opened task reads, and what follows from it. */
export default function useTaskFacts(item: CoworkItem) {
    const planQuery = useCoworkPlanQuery(item.id);
    const plan = planQuery.data;
    // Read the runs again when a run starts or ends (the task itself is read again while it runs).
    const runHistory = useCoworkRunsQuery(item.id, item.runCount * 2 + (isRunning(item) ? 1 : 0));
    const runs = runHistory.data?.runs;
    const latest = latestRunOf(runs);
    const liveRun = liveRunOf(runs);
    const trace = useTrace(item.id, plan, liveRun, latest);
    const work = useStepsWork(item, plan, latest);
    const { starting, testing } = testOf(work, plan);
    const { job, changing, making } = jobOf(work, item, plan);
    const cards = useCardsOf(item, plan?.draft?.fingerprint);
    const going = taskStatus(item, cards, { work: workOf({ making, changing, testing }, work, plan), waits: stepsWait(plan), outcome: latest?.outcome?.kind });
    const now = liveKind({ making, changing, testing, running: going === 'running' || !!liveRun, starting: going === 'starting' });
    const stopping = useStopping(item) && now !== null && now !== 'starting';
    const kind = stopping ? 'stopping' : now;
    const planFailed = planQuery.isError;
    const lastTest = useLastTest(item.id, plan, work.here.tryState);
    return {
        ...work, plan, planFailed, planReady: planQuery.isSuccess || planFailed, reloadPlan: () => { void planQuery.refetch(); },
        runHistory, runs: runs ?? [], cards, liveRun, latest, live: kind !== null, liveKind: kind, job, startingTest: starting,
        mode: taskModeOf(item, plan),
        blocked: holding(cards).length > 0, firstRun: (kind === 'running' || kind === 'starting') && dueFirstRun(item),
        heldBy: heldByOf({ item, live: kind, cards, plan, planFailed }),
        status: currentStatus(kind, going),
        lastTest, trace, problem: lastProblem(kind, work.here.tryState, latest, trace),
    };
}

export type Facts = ReturnType<typeof useTaskFacts>;
