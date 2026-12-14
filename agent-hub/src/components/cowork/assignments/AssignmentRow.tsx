/**
 * One row of "Your assignments" (./CoworkLibrary.tsx): the standard list row with when it runs, what comes next and
 * when it last ran, and on the right its status (../CoworkStatusPill.tsx, as on its own page). A running assignment says
 * "Running · step 2 of 4" (its fixed steps, read from the run's trace), one whose steps are tested "Testing · step 2
 * of 4", and both can be stopped right there; until that has ended it says Stopping.
 */
import { useEffect, useState } from 'react';
import { CalendarClock, Mail, Pause, Repeat, Square } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/ui/Button';
import { ListRow } from '@/ui/ListRow';
import { useCoworkItemActions } from '@/api/coworkTask';
import { stopCowork } from '@/api/coworkApi';
import { isMaking } from '@/api/coworkState';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { useCoworkRunsQuery } from '@/api/queries/coworkReads';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import type { CoworkItem } from '@/api/cowork.types';
import { whenLine } from '../coworkOverviewModel';
import CoworkStatusPill from '../CoworkStatusPill';
import { lastLine, nextLine } from '../coworkTaskRowModel';
import { isLiveStatus, startsByItself, type TaskStatus } from '../coworkTaskStatus';
import { clearStopping, markStopping, useStopping } from '../stopping';
import type { TaskFocus } from '../CoworkNeedFrame';
import { runningStep } from './assignmentModel';
import { SMALL } from './assignmentUi';

/** "step 2 of 4" of the run on the go, when it follows fixed steps; empty otherwise. */
function useStepDetail(item: CoworkItem, t: TranslateFn): string {
    const runs = useCoworkRunsQuery(item.id, item.runCount).data?.runs;
    const live = runs?.find((r) => r.status === 'running');
    const trace = useCoworkRunTrace(item.id, item.planId && live ? live.id : '').data;
    const at = runningStep(trace?.steps);
    return at ? t('assignments.row.step', 'step {step} of {total}', at) : '';
}

/** "step 2 of 4" of the test of its steps that is on the go; empty while they are still being made. */
function makingDetail({ planJob }: CoworkItem, t: TranslateFn): string {
    const step = isMaking(planJob) ? planJob?.step : null;
    return step ? t('assignments.row.step', 'step {step} of {total}', { step: step.number, total: step.total }) : '';
}

function LiveStatus({ item, status }: { item: CoworkItem; status: TaskStatus }) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const runDetail = useStepDetail(item, t);
    const stopping = useStopping(item);
    const detail = status === 'running' ? runDetail : makingDetail(item, t);
    const [refused, setRefused] = useState<string | null>(null);
    const stop = useMutation({
        mutationFn: () => stopCowork(item.id),
        onSuccess: () => { markStopping(item); return client.invalidateQueries({ queryKey: ['cowork'] }); },
        onError: (err) => setRefused(messageOf(err, t('assignments.row.stop_failed', 'Bee could not stop it.'))),
    });
    return (
        <>
            <CoworkStatusPill status={stopping ? 'stopping' : status} detail={stopping ? undefined : detail || undefined} />
            {/* Nothing of it runs yet: there is nothing to stop. */}
            {status !== 'starting' && <Button size="sm" variant="secondary" icon={Square} busy={stop.isPending || stopping} onClick={() => { setRefused(null); stop.mutate(); }}
                aria-label={t('assignments.row.stop_label', 'Stop “{title}”', { title: item.title })} data-testid="assignment-stop">
                {t('assignments.row.stop', 'Stop')}
            </Button>}
            {refused && <span role="alert" className={`max-w-[200px] ${SMALL}`}>{refused}</span>}
        </>
    );
}

/** On is what an assignment normally is: only what differs from it is said. */
const Status = ({ status }: { status: TaskStatus }) => (status === 'scheduled' ? null : <CoworkStatusPill status={status} />);

/** There is a result to look at: its last run ended well (also when it will run again). */
function hasResult(item: CoworkItem, status: TaskStatus): boolean {
    if (status === 'done' || status === 'nothing') return true;
    return (status === 'scheduled' || status === 'paused') && item.lastStatus === 'success';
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
    if (!hasResult(item, status)) return null;
    return <Button size="sm" variant="secondary" onClick={() => onOpen('result')} aria-label={t('assignments.row.view_result_label', 'View the result of “{title}”', { title })} data-testid="assignment-view-result">
        {t('assignments.row.view_result', 'View result')}
    </Button>;
}

/** Request the desired state explicitly. A stale list or a double click must never resume a paused assignment. */
function PauseAssignment({ item, onDone }: { item: CoworkItem; onDone: (message: string) => void }) {
    const { t } = useTranslation();
    const { change } = useCoworkItemActions(item.id);
    const title = item.title || t('assignments.untitled', 'Untitled assignment');
    const pause = async () => {
        onDone('');
        try {
            await change.mutateAsync({ isActive: false });
            onDone(t('cowork_guide.paused', '“{title}” is paused. Open it to resume.', { title }));
        } catch {
            onDone(t('cowork_guide.pause_failed', 'Could not pause this assignment. Try again.'));
        }
    };
    return <>
        <Button size="sm" variant="ghost" icon={Pause} busy={change.isPending} onClick={() => { void pause(); }} aria-label={t('cowork_guide.pause', 'Pause “{title}”', { title })}>
            <span className="cowork-pause-label">{t('cowork_task.action.pause', 'Pause')}</span>
        </Button>
    </>;
}

export default function AssignmentRow({ item, status, outcome, changeWaits = false, showLast = false, onOpen, onDone }: {
    item: CoworkItem; status: TaskStatus; outcome?: string;
    /** A change its owner asked for waits for their review. */
    changeWaits?: boolean;
    /** Say when it last ran, where a line has room for it. */
    showLast?: boolean;
    onOpen: (focus?: TaskFocus) => void;
    onDone: (message: string) => void;
}) {
    const { t, locale } = useTranslation();
    const language = locale || 'en';
    const live = isLiveStatus(status);
    useEffect(() => { if (!live) clearStopping(item.id); }, [live, item.id]);
    // Beside a status that says it is on the go, "Now" says nothing more.
    const next = live ? '' : nextLine(item, status, t, language);
    // Its one run is said by "Ran once"; one that comes back says when it was last.
    const last = showLast && !live && startsByItself(item) ? lastLine(item, t, language) : '';
    const meta = [whenLine(item, t, false, language), next, last].filter(Boolean).join(' · ');
    const Icon = item.triggerKind === 'app_event' ? Mail : startsByItself(item) ? Repeat : CalendarClock;
    return (
        <li data-testid="assignment-row" data-status={status} data-outcome={outcome}>
            <ListRow icon={Icon} title={item.title || t('assignments.untitled', 'Untitled assignment')} meta={meta} onOpen={() => onOpen()}
                trailing={live ? <LiveStatus item={item} status={status} /> : <>
                    <Status status={status} />
                    <NextAction item={item} status={status} changeWaits={changeWaits} onOpen={onOpen} />
                    {status === 'scheduled' && item.isActive && <PauseAssignment item={item} onDone={onDone} />}
                </>} />
        </li>
    );
}
