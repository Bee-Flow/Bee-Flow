/**
 * What an assignment's page says about now (./CoworkTaskView.tsx, ./CoworkTaskBee.tsx): its status and when it runs,
 * what waits for the owner, what is on the go, the latest result, and its runs.
 */
import { type ReactNode, useState } from 'react';
import { CalendarClock, CalendarDays, History } from 'lucide-react';
import type { NeedCardData } from '../coworkNeedsModel';
import CoworkNeedCard from '../CoworkNeedCard';
import CoworkStatusPill from '../CoworkStatusPill';
import { whenLine } from '../coworkOverviewModel';
import { lastLine } from '../coworkTaskRowModel';
import { startsByItself } from '../coworkTaskStatus';
import type { TaskFocus } from '../CoworkNeedFrame';
import type { CoworkSheetPanelProps } from '../coworkSheetPanels';
import { LINK_INLINE } from '../coworkUi';
import CoworkPlannerWords from './CoworkPlannerWords';
import CoworkTaskLive from './CoworkTaskLive';
import CoworkTaskOffer from './CoworkTaskOffer';
import CoworkTaskResult, { AutoFixNote } from './CoworkTaskResult';
import CoworkTaskRuns from './CoworkTaskRuns';
import CoworkTaskTested, { triedResultOf } from './CoworkTaskTested';
import { nextMoment, runFailed, runStatus } from './coworkTaskModel';
import { META } from './taskUi';
import type { Facts } from './useTaskFacts';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

/**
 * Its next run is in the line: while it goes on by itself, also after a run that failed. Before its first run that is
 * what Bee says above the orb (./taskMoment.ts), and not said twice.
 */
function saysNext(item: CoworkItem, { status, latest }: Facts): boolean {
    if (!latest || !startsByItself(item)) return false;
    return status === 'scheduled' || (status === 'failed' && runFailed(latest));
}

/** The status, when it runs, and what comes next or came last: the line under the assignment's name. */
export function StatusLine({ item, facts, testId, t }: { item: CoworkItem; facts: Facts; testId?: string; t: TranslateFn }) {
    const { locale } = useTranslation();
    const next = saysNext(item, facts) ? nextMoment(item, t, locale) : null;
    const last = facts.latest && !facts.live ? lastLine({ lastRunAt: facts.latest.startedAt, timezone: item.timezone }, t, locale) : null;
    return <p className="cowork-task-timing m-0 flex flex-wrap items-center gap-2" data-testid={testId}>
        <CoworkStatusPill status={facts.status} animate={false} />
        <span className={META} data-testid="cowork-task-when">
            <span><CalendarDays size={15} aria-hidden="true" />{whenLine(item, t, false, locale)}</span>
            {next && <span className="cowork-scheduled-next"><CalendarClock size={15} aria-hidden="true" />{t('cowork_task.result.next', 'Next: {when}', { when: next })}</span>}
            {last && <span className="cowork-scheduled-last"><History size={15} aria-hidden="true" />{last}</span>}
        </span>
    </p>;
}

export function RunRead({ facts, t, children }: { facts: Facts; t: TranslateFn; children: ReactNode }) {
    const query = facts.runHistory;
    if (query.data) return <>{children}</>;
    return query.isError ? <div className="flex flex-wrap items-center gap-2">
        <p role="alert">{t('cowork_task.runs.load_failed', 'I couldn’t load the runs for this task.')}</p>
        <button type="button" className={LINK_INLINE} disabled={query.isFetching} onClick={() => { void query.refetch(); }}>{t('cowork_task.retry', 'Try again')}</button>
    </div> : <p role="status" className={META}>{t('cowork_pages.loading', 'Loading…')}</p>;
}

export function RunHistory({itemId, facts, onSteps, t}: {itemId: string; facts: Facts; onSteps?: () => void; t: TranslateFn}) {
    return <RunRead facts={facts} t={t}>
        <CoworkTaskRuns coworkId={itemId} runs={facts.runs} total={facts.runHistory.data?.total} onSteps={onSteps} withReceipts heading={t('cowork_task.history.runs', 'Runs')} t={t} />
    </RunRead>;
}

/** While the first run of an approved one-off is on the go; nothing at any other time. */
function startingMessage(item: CoworkItem, { firstRun, liveKind }: Facts, t: TranslateFn): string | undefined {
    if (!firstRun || liveKind !== 'running') return undefined;
    const status = item.planId
        ? t('cowork_task.live.approved_running', 'Approved · Bee is working on your assignment.')
        : t('cowork_task.live.working', 'Working on it');
    return status + ' ' + t('cowork_task.live.result_here', 'Your result will appear in this assignment.');
}

export function CurrentActivity({ item, facts, action, t }: { item: CoworkItem; facts: Facts; action?: ReactNode; t: TranslateFn }) {
    const [observedRunId, setObservedRunId] = useState<string | null>(null);
    if (facts.liveRun && observedRunId !== facts.liveRun.id) setObservedRunId(facts.liveRun.id);
    const latest = facts.latest;
    const completed = latest && latest.id === observedRunId && runStatus(latest) === 'done' ? latest : null;
    if (!facts.live && (!completed || facts.blocked)) return null;
    const run = facts.liveRun ?? completed;
    const message = startingMessage(item, facts, t);
    return <>
        {message && run && <p role="status" className={META}>{message}</p>}
        <CoworkTaskLive action={action} startingTest={facts.startingTest} coworkId={item.id} kind={facts.liveKind} prompt={item.prompt} making={facts.maker.making} job={facts.job} tryState={facts.tryOut.state}
            liveRun={run} runOrder={facts.plan?.draft?.view.runOrder} startingMessage={message} t={t} />
    </>;
}

/**
 * The cards of this assignment, with the one that is in the middle of something ("sent; always allow?") kept until it
 * is through, also when what it was about is answered and no longer waits.
 */
function useHeldCard(cards: readonly NeedCardData[]): [readonly NeedCardData[], (need: NeedCardData | null) => void] {
    const [held, hold] = useState<NeedCardData | null>(null);
    return [held && !cards.some((card) => card.key === held.key) ? [held, ...cards] : cards, hold];
}

interface NowProps {
    item: CoworkItem; facts: Facts; mayPlan: boolean; open: CoworkSheetPanelProps['open']; onChange: () => void;
    onRun: () => void;
    /** Bee says what was done here. */
    say: (line: string) => void;
    onRuns?: () => void;
    locale: string; t: TranslateFn;
}

/** The cards that are shown: not the one whose decision is on the preview, nor the one a running making is about. */
function shownCards(cards: readonly NeedCardData[], { tested, live }: { tested: boolean; live: boolean }): NeedCardData[] {
    return cards.filter((need) => !(tested && need.kind === 'check') && need.kind !== 'change' && !(live && (need.kind === 'setup' || need.kind === 'check' || need.kind === 'first_test')));
}

/** What waits for the owner, what is on the go, or the latest result; and what it could do cheaper. */
export function NowOfTask({ item, facts, mayPlan, open, onChange, say, onRun, onRuns, locale, t }: NowProps) {
    const [cards, hold] = useHeldCard(facts.cards);
    const onOpenTask = (itemId: string, focus?: TaskFocus) => open({ kind: 'task', id: itemId, ...(focus ? { focus } : {}) });
    const quiet = !facts.blocked && !facts.live;
    // Steps that wait for approval and whose test left something to show: the owner decides on what they see.
    const tested = !facts.live && !!triedResultOf(facts.plan);
    return (
        <>
            {shownCards(cards, { tested, live: facts.live }).map((need) => <CoworkNeedCard key={need.key} need={need} solo onOpenTask={onOpenTask} onDone={say} onRun={onRun} onHold={hold} />)}
            {!facts.live && <CoworkPlannerWords plan={facts.plan} t={t} />}
            {facts.plan && tested && (
                <CoworkTaskTested coworkId={item.id} plan={facts.plan} changed={cards.some((card) => card.kind === 'check' && card.changed)} schedule={item} onApproved={say} onChooseTime={() => onOpenTask(item.id, 'when')} onChange={onChange}
                    onTest={facts.startTest} onMakeAgain={() => { void facts.startMaking(); }} t={t} />
            )}
            <CurrentActivity item={item} facts={facts} t={t} />
            {quiet && (
                <>
                    <AutoFixNote coworkId={item.id} t={t} />
                    {!tested && <RunRead facts={facts} t={t}><CoworkTaskResult item={item} latest={facts.latest} locale={locale} onRuns={onRuns} owned t={t} /></RunRead>}
                    <CoworkTaskOffer coworkId={item.id} hasSteps={facts.mode === 'steps'} mayPlan={mayPlan} making={facts.maker.making.running} onMakeFromRuns={() => { void facts.startMaking(true); }} t={t} />
                </>
            )}
        </>
    );
}
