/**
 * One row of "Your assignments" (./CoworkLibrary.tsx): the standard list row with when it runs, what comes next and
 * when it last ran, and on the right its status (../CoworkStatusPill.tsx, as on its own page). A running assignment says
 * "Running · step 2 of 4" (its fixed steps, read from the run's trace), one whose steps are tested "Testing · step 2
 * of 4", and both can be stopped right there; until that has ended it says Stopping.
 */
import { useEffect, useId, useState } from 'react';
import { CalendarClock, Mail, Repeat, Square } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/ui/Button';
import ScheduleSwitch from './ScheduleSwitch';
import { stopCowork } from '@/api/coworkApi';
import { isMaking } from '@/api/coworkState';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { useCoworkRunsQuery } from '@/api/queries/coworkReads';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import type { CoworkItem } from '@/api/cowork.types';
import { pageIntent } from '../coworkSheetPanels';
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

function LiveStatus({ item, status, compact }: { item: CoworkItem; status: TaskStatus; compact: boolean }) {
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
            <CoworkStatusPill animate={!compact} status={stopping ? 'stopping' : status} detail={stopping ? undefined : detail || undefined} />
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
        return <Button size="sm" variant="secondary" onClick={() => onOpen('review')} aria-label={t('cowork_routines.home.action', '{action} — {title}', { action: t('assignments.row.review_change', 'Review change'), title })} data-testid="assignment-review-change">
            {t('assignments.row.review_change', 'Review change')}
        </Button>;
    }
    if (!hasResult(item, status)) return null;
    return <Button size="sm" variant="secondary" onClick={() => onOpen('result')} aria-label={t('cowork_routines.home.action', '{action} — {title}', { action: t('assignments.row.view_result', 'View result'), title })} data-testid="assignment-view-result">
        {t('assignments.row.view_result', 'View result')}
    </Button>;
}

interface RowProps {
    item: CoworkItem; status: TaskStatus; outcome?: string;
    /** A change its owner asked for waits for their review. */
    changeWaits?: boolean;
    /** Say when it last ran, where a line has room for it. */
    showLast?: boolean;
    onOpen: (focus?: TaskFocus) => void;
    compact?: boolean;
    onDone: (message: string) => void;
}

function RowIcon({ item }: { item: CoworkItem }) {
    const Icon = item.triggerKind === 'app_event' ? Mail : startsByItself(item) ? Repeat : CalendarClock;
    return <span className="cowork-row-icon"><Icon size={17} aria-hidden="true" /></span>;
}

function useRowTimes({ item, status, showLast, compact }: RowProps) {
    const { t, locale } = useTranslation();
    const language = locale || 'en';
    const live = isLiveStatus(status);
    // Beside a status that says it is on the go, "Now" says nothing more.
    const event = item.triggerKind && item.triggerKind !== 'schedule';
    const next = live || event ? '' : nextLine(item, status, t, language);
    // Its one run is said by "Ran once"; one that comes back says when it was last.
    const last = (showLast || (compact && !next)) && !live && (compact || startsByItself(item)) ? lastLine(item, t, language) : '';
    const when = (!compact || !next) && whenLine(item, t, false, language);
    return { next, last, when, t };
}

function RowLabel(props: RowProps) {
    const metaId = useId();
    const { item, status, compact, onOpen } = props;
    const { next, last, when, t } = useRowTimes(props);
    return <div className="cowork-assignment-open" {...pageIntent('task')}>
        <RowIcon item={item} />
        <div className="cowork-row-description">
            <button type="button" data-testid="assignment-title" className="cowork-row-title" aria-describedby={metaId}
                onClick={() => onOpen(compact && hasResult(item, status) && !next ? 'result' : undefined)}>
                {item.title || t('assignments.untitled', 'Untitled assignment')}
            </button>
            <span id={metaId} className="cowork-row-meta">
                {when && <span>{when}</span>}
                {next && <span>{next}</span>}
                {last && <span>{last}</span>}
            </span>
        </div>
    </div>;
}

export default function AssignmentRow(props: RowProps) {
    const { item, status, outcome, changeWaits = false, compact = false, onOpen, onDone } = props;
    const live = isLiveStatus(status);
    useEffect(() => { if (!live) clearStopping(item.id); }, [live, item.id]);
    return <li className="cowork-assignment-row" data-testid={compact ? 'cowork-glance-row' : 'assignment-row'} data-status={status} data-outcome={outcome}>
        <div className="cowork-row-layout">
            <RowLabel {...props} />
            <div className="cowork-row-actions">
                {live ? <LiveStatus item={item} status={status} compact={compact} /> : <>
                    <Status status={status} />
                    {(!compact || changeWaits) && <NextAction item={item} status={status} changeWaits={changeWaits} onOpen={onOpen} />}
                    {!changeWaits && <ScheduleSwitch item={item} status={status} onDone={onDone} />}
                </>}
            </div>
        </div>
    </li>;
}
