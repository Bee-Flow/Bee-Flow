/**
 * What an assignment's page says about now (./CoworkTaskView.tsx, ./CoworkTaskBee.tsx): its status and when it runs,
 * what waits for the owner, what is on the go, the latest result, and its runs.
 */
import { type ReactNode, useState } from 'react';
import CoworkNeedCard from '../CoworkNeedCard';
import CoworkStatusPill from '../CoworkStatusPill';
import { whenLine } from '../coworkOverviewModel';
import { canTry } from '../coworkPlanModel';
import type { CoworkSheetPanelProps } from '../coworkSheetPanels';
import { LINK_INLINE } from '../coworkUi';
import CoworkTaskLive from './CoworkTaskLive';
import CoworkTaskOffer from './CoworkTaskOffer';
import CoworkTaskResult, { AutoFixNote } from './CoworkTaskResult';
import CoworkTaskRuns from './CoworkTaskRuns';
import CoworkTaskTested, { triedResultOf } from './CoworkTaskTested';
import { runStatus } from './coworkTaskModel';
import { META } from './taskUi';
import type { Facts } from './useTaskFacts';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

/** The status and when it runs: the line under the assignment's name. */
export function StatusLine({ item, facts, testId, t }: { item: CoworkItem; facts: Facts; testId?: string; t: TranslateFn }) {
    return <p className="m-0 flex flex-wrap items-center gap-2" data-testid={testId}><CoworkStatusPill status={facts.status} animate={false} /><span className={META} data-testid="cowork-task-when">{whenLine(item, t)}</span></p>;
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

function startingMessage(item: CoworkItem, t: TranslateFn) {
    const status = item.planId
        ? t('cowork_task.live.approved_running', 'Approved · Bee is working on your assignment.')
        : t('cowork_task.live.working', 'Working on it');
    return status + ' ' + t('cowork_task.live.result_here', 'Your result will appear in this assignment.');
}

export function CurrentActivity({ item, facts, t }: { item: CoworkItem; facts: Facts; t: TranslateFn }) {
    const [observedRunId, setObservedRunId] = useState<string | null>(null);
    if (facts.liveRun && observedRunId !== facts.liveRun.id) setObservedRunId(facts.liveRun.id);
    const latest = facts.latest;
    const completed = latest && latest.id === observedRunId && runStatus(latest) === 'done' ? latest : null;
    if (!facts.live && (!completed || facts.blocked)) return null;
    const run = facts.liveRun ?? completed;
    const message = facts.firstRun ? startingMessage(item, t) : undefined;
    return <>
        {message && run && <p role="status" className={META}>{message}</p>}
        <CoworkTaskLive startingTest={facts.startingTest} coworkId={item.id} making={facts.maker.making} tryState={facts.tryOut.state}
            liveRun={run} runOrder={facts.plan?.draft?.view.runOrder} startingMessage={message} t={t} />
    </>;
}

/** What waits for the owner, what is on the go, or the latest result; and what it could do cheaper. */
export function NowOfTask({ item, facts, mayPlan, open, onChange, locale, t }: { item: CoworkItem; facts: Facts; mayPlan: boolean; open: CoworkSheetPanelProps['open']; onChange: () => void; locale: string; t: TranslateFn }) {
    const [done, setDone] = useState<string | null>(null);
    const onOpenTask = (itemId: string, focus?: 'steps' | 'review' | 'result') => open({ kind: 'task', id: itemId, ...(focus ? { focus } : {}) });
    const quiet = !facts.blocked && !facts.live;
    // Steps that wait for approval and whose test left something to show: the owner decides on what they see.
    const check = triedResultOf(facts.plan) ? facts.cards.find((c) => c.kind === 'check' && !!c.fingerprint) : undefined;
    return (
        <>
            {done && !facts.live && <p role="status" className={META} data-testid="cowork-task-done">{done}</p>}
            {facts.cards.filter((need) => need !== check).map((need) => <CoworkNeedCard key={need.key} need={need} solo onOpenTask={onOpenTask} onDone={setDone} />)}
            {facts.plan && !facts.live && (
                <CoworkTaskTested coworkId={item.id} plan={facts.plan} fingerprint={check?.fingerprint ?? null} changed={!!check?.changed} schedule={item} onApproved={setDone} onChange={onChange}
                    onTest={() => facts.tryOut.start.mutate()} testing={facts.tryOut.start.isPending || !canTry(facts.plan)} t={t} />
            )}
            <CurrentActivity item={item} facts={facts} t={t} />
            {quiet && (
                <>
                    <AutoFixNote coworkId={item.id} t={t} />
                    <RunRead facts={facts} t={t}><CoworkTaskResult item={item} latest={facts.latest} locale={locale} t={t} /></RunRead>
                    <CoworkTaskOffer coworkId={item.id} hasSteps={facts.mode === 'steps'} mayPlan={mayPlan} making={facts.maker.making.running} onMakeFromRuns={() => { void facts.maker.start(true); }} t={t} />
                </>
            )}
        </>
    );
}
