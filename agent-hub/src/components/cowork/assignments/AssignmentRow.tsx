/**
 * One row of "Your assignments" (./CoworkLibrary.tsx): the standard list row with when it runs and what comes next,
 * and on the right its status. A running assignment says "Running · step 2 of 4" (its fixed steps, read from the run's
 * trace) and can be stopped right there.
 */
import { useState } from 'react';
import { Mail, Repeat, Square } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/ui/Button';
import { ListRow } from '@/ui/ListRow';
import { StatusPill } from '@/ui/StatusPill';
import { stopCowork } from '@/api/coworkApi';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { useCoworkRunsQuery } from '@/api/queries/coworkReads';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import type { CoworkItem } from '@/api/cowork.types';
import CoworkStatusPill from '../CoworkStatusPill';
import { whenLine } from '../coworkOverviewModel';
import { nextLine } from '../coworkTaskRowModel';
import type { TaskStatus } from '../coworkTaskStatus';
import type { TaskFocus } from '../CoworkNeedFrame';
import { pillOf, runningStep } from './assignmentModel';
import { SMALL } from './assignmentUi';

/** "step 2 of 4" of the run on the go, when it follows fixed steps; empty otherwise. */
function useStepDetail(item: CoworkItem, t: TranslateFn): string {
    const runs = useCoworkRunsQuery(item.id, item.runCount).data?.runs;
    const live = runs?.find((r) => r.status === 'running');
    const trace = useCoworkRunTrace(item.id, item.planId && live ? live.id : '').data;
    const at = runningStep(trace?.steps);
    return at ? t('assignments.row.step', 'step {step} of {total}', at) : '';
}

function RunningStatus({ item }: { item: CoworkItem }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const detail = useStepDetail(item, t);
    const [refused, setRefused] = useState<string | null>(null);
    const stop = useMutation({
        mutationFn: () => stopCowork(item.id),
        onSuccess: () => client.invalidateQueries({ queryKey: ['cowork'] }),
        onError: (err) => setRefused(messageOf(err, t('assignments.row.stop_failed', 'Bee could not stop it.'))),
    });
    return (
        <>
            <StatusPill status="running" detail={detail || undefined} />
            <Button size="sm" variant="secondary" icon={Square} busy={stop.isPending} onClick={() => { setRefused(null); stop.mutate(); }}
                aria-label={t('assignments.row.stop_label', 'Stop “{title}”', { title: item.title })} data-testid="assignment-stop">
                {t('assignments.row.stop', 'Stop')}
            </Button>
            {refused && <span role="alert" className={`max-w-[200px] ${SMALL}`}>{refused}</span>}
        </>
    );
}

function Status({ status }: { status: TaskStatus }) {
    const { t } = useTranslation();
    if (status === 'scheduled') return null;
    if (status === 'stopped') return <CoworkStatusPill status={status} animate={false} />;
    if (status === 'nothing') return <StatusPill status="done" detail={t('assignments.status.nothing', 'nothing to do')} />;
    return <StatusPill status={pillOf(status)} />;
}

/** The next thing to do with it, beside its status: its result once it ran, the change that waits for review. */
function NextAction({ item, status, changeWaits, onOpen }: { item: CoworkItem; status: TaskStatus; changeWaits: boolean; onOpen: (focus: TaskFocus) => void }) {
    const { t } = useTranslation();
    const title = item.title || t('assignments.untitled', 'Untitled assignment');
    if (changeWaits) {
        return <Button size="sm" variant="secondary" onClick={() => onOpen('review')} aria-label={t('assignments.row.review_change_label', 'Review the change to “{title}”', { title })} data-testid="assignment-review-change">
            {t('assignments.row.review_change', 'Review change')}
        </Button>;
    }
    const ran = status === 'done' || status === 'nothing' || (status === 'scheduled' && item.lastStatus === 'success');
    if (!ran) return null;
    return <Button size="sm" variant="secondary" onClick={() => onOpen('result')} aria-label={t('assignments.row.view_result_label', 'View the result of “{title}”', { title })} data-testid="assignment-view-result">
        {t('assignments.row.view_result', 'View result')}
    </Button>;
}

export default function AssignmentRow({ item, status, outcome, changeWaits = false, onOpen }: {
    item: CoworkItem; status: TaskStatus; outcome?: string;
    /** A change its owner asked for waits for their review. */
    changeWaits?: boolean;
    onOpen: (focus?: TaskFocus) => void;
}) {
    const { t, locale } = useTranslation();
    const next = nextLine(item, status, t, locale || 'en');
    const meta = [whenLine(item, t), next].filter(Boolean).join(' · ');
    const running = status === 'running' && item.lastStatus === 'running';
    return (
        <li data-testid="assignment-row" data-status={status} data-outcome={outcome}>
            <ListRow icon={item.triggerKind === 'app_event' ? Mail : Repeat} title={item.title || t('assignments.untitled', 'Untitled assignment')} meta={meta} onOpen={() => onOpen()}
                trailing={running ? <RunningStatus item={item} /> : <><Status status={status} /><NextAction item={item} status={status} changeWaits={changeWaits} onOpen={onOpen} /></>} />
        </li>
    );
}
