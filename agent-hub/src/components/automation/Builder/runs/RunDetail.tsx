import { useCallback, useMemo } from 'react';
import type { RunRowData, RunStepRecord, RunStepsPayload } from '@/api/queries/automation/runs';
import { useRun, useRunSteps } from '@/api/queries/automation/runs';
import { buildRunStepLabelMap, buildRunStepMap, runStepLabel } from '../flow/displayHelpers';
import { useTranslation } from '@/hooks/useTranslation';
import useRerunFromStep from '@/hooks/automationBuilder/useRerunFromStep';
import type { RerunSideEffect } from '@/api/queries/automation/rerun';
import { useBuilderConfirm } from '../BuilderConfirmContext';
import { runStepTypeMap } from './bindingMisses';
import { useVersionOffer } from './VersionRetry';
import { isPreview } from './retryPrompt';
import { runPhase } from './runPhase';
import { latestSteps } from './runIo';
import { mayEditRun } from '@/api/queries/automation/runAccess';
import RunLoadFailure from './RunLoadFailure';
import RunDetailHeader from './RunDetailHeader';
import RunTimeline from './RunTimeline';
import RunSnapshot from './RunSnapshot';
import RunIo from './RunIo';
import SavedWaitPanel from './SavedWaitPanel';

interface RunDetailProps {
    automationId: string;
    liveVersion?: number | null;
    runId: string;
    seed: RunRowData | null;
    active: boolean;
    selectedStepId: string | null;
    onSelectStep: (stepId: string | null) => void;
    onOpenRun: (runId: string) => void;
    onOpenEditor?: (stepId?: string | null) => void;
    onViewCanvas: () => void;
    onPreviewRun?: (runId: string) => void;
    onClose: () => void;
    onCompare?: (otherRunId: string) => void;
}

/** The step the right side shows: the picked one, else the last that produced something. */
function focusStep(rows: RunStepRecord[], selectedStepId: string | null, run: RunRowData): RunStepRecord | null {
    const stopped = run.status === 'error' || run.status === 'failed';
    const needsReview = stopped || run.outcome?.code === 'partial';
    const target = run.awaitingStepId || (needsReview ? run.outcome?.params?.stepId : null);
    return rows.find(s => s.stepId === selectedStepId)
        || rows.find(s => s.stepId === target)
        || rows.find(s => s.status?.startsWith('awaiting'))
        || (stopped && [...rows].reverse().find(s => s.status === 'error' || s.status === 'failed'))
        || [...rows].reverse().find(s => s.output != null || s.error)
        || rows[rows.length - 1] || null;
}

function hiddenRunData(run: RunRowData, steps: RunStepsPayload | undefined) {
    return !!run.dataHidden || !steps || steps.steps.some(s => s.dataHidden);
}

/** One run: the sentence, how it came about, and every step's in and out. */
export default function RunDetail({
    automationId, liveVersion, runId, seed, active, selectedStepId, onSelectStep, onOpenRun, onOpenEditor, onViewCanvas, onClose, onCompare, onPreviewRun,
}: RunDetailProps) {
    const runQuery = useRun(runId, active);
    const stepsQuery = useRunSteps(runId, active);
    const run: RunRowData = { ...seed, ...runQuery.data, id: runId };
    const hidden = stepsQuery.isError || hiddenRunData(run, stepsQuery.data);
    const review = useVersionOffer(automationId, run, hidden || !runQuery.data, onOpenRun, liveVersion);
    const { t } = useTranslation();
    // A URL can outlive a permission grant, or pair a run with a different
    // automation. Neither case may reuse the previous cached step data.
    const unavailable = runQuery.error || (run.automationId && run.automationId !== automationId ? 'different' : null);
    if (unavailable) {
        return <RunLoadFailure issue={unavailable} onBack={onClose} onRetry={() => {
            void runQuery.refetch();
            void stepsQuery.refetch();
        }} />;
    }
    if (review.content) return review.content;
    return (
        <div className="h-full min-h-0 min-w-0 flex flex-col text-xs @container/rundetail">
            <RunDetailHeader
                automationId={automationId}
                run={run}
                onOpenRun={onOpenRun}
                onOpenEditor={onOpenEditor}
                onClose={onClose}
                onCompare={onCompare}
                onVersionRetry={review.open}
                onPreviewRun={onPreviewRun}
                dataHidden={review.hidden}
                selectedStepId={selectedStepId}
            />
            {active && runQuery.data && !hidden && <SavedWaitPanel run={run} onCancelled={() => {
                void runQuery.refetch();
                void stepsQuery.refetch();
            }} />}
            {stepsQuery.error ? <RunLoadFailure issue={stepsQuery.error} onRetry={() => { void stepsQuery.refetch(); }} />
                : !stepsQuery.data || !runQuery.data ? <p role="status" className="p-5 text-[var(--text-secondary)]">{t('automation_canvas.loading_run', 'Loading run details…')}</p>
                : <RunSteps key={run.id} run={run} automationId={automationId} data={stepsQuery.data}
                    canEdit={!hidden && mayEditRun(run)} selectedStepId={selectedStepId}
                    onSelectStep={onSelectStep} onOpenRun={onOpenRun} onViewCanvas={onViewCanvas} onOpenEditor={onOpenEditor} />}
        </div>
    );
}

type StepsProps = Pick<RunDetailProps, 'automationId' | 'selectedStepId' | 'onSelectStep' | 'onOpenRun' | 'onViewCanvas' | 'onOpenEditor'> & {
    canEdit: boolean;
    data: RunStepsPayload;
    run: RunRowData;
};

function RunSteps({ run, data, canEdit, automationId, selectedStepId, onSelectStep, onOpenRun, onViewCanvas, onOpenEditor }: StepsProps) {
    const { t } = useTranslation();
    const runId = run.id;
    const steps = data.steps;
    const definition = data.definition ?? null;
    const labelById = useMemo(() => buildRunStepLabelMap(definition), [definition]);
    const stepById = useMemo(() => buildRunStepMap(definition), [definition]);
    const typeById = useMemo(() => runStepTypeMap(definition), [definition]);
    const rows = useMemo(() => latestSteps(steps), [steps]);
    const step = focusStep(rows, selectedStepId, run);
    const confirm = useBuilderConfirm() as (opts: Record<string, unknown>) => Promise<boolean>;
    const labelOf = useCallback((id: string) => String(runStepLabel(labelById, id)), [labelById]);
    const confirmSideEffects = useCallback((effects: RerunSideEffect[], simulated: string[]) => confirm({
        title: t('runs.rerun.confirm_title', 'Run these steps again?'),
        description: (
            <div className="flex flex-col gap-2">
                <p>{t('automation_edits.rerun_live', 'These steps may send messages or write data again using the selected run’s data.')}</p>
                <ul className="list-disc pl-5">
                    {effects.map(e => (
                        <li key={e.stepId}>
                            {e.label || labelOf(e.stepId)}
                            {' '}
                            <span className="text-[var(--text-tertiary)]">
                                ({e.effect === 'sends'
                                    ? t('runs.rerun.effect_sends', 'sends something')
                                    : t('runs.rerun.effect_writes', 'writes data')})
                            </span>
                        </li>
                    ))}
                </ul>
                {simulated.length > 0 && <p>{t('automation_edits.simulated', 'Simulated steps include {steps}.', { steps: simulated.map(labelOf).join(', ') })}</p>}
            </div>
        ),
        confirmLabel: t('runs.rerun.confirm_label', 'Re-run anyway'),
        destructive: true,
    }), [confirm, t, labelOf]);
    const { rerun, busyStepId, error: rerunError, clearError } = useRerunFromStep({
        automationId, t, labelOf, confirmSideEffects, onStarted: onOpenRun,
    });
    const pickStep = useCallback((sid: string | null) => { clearError(); onSelectStep(sid); }, [clearError, onSelectStep]);

    const resume = canEdit && !isPreview(run) && runPhase(run).terminal ? (sid: string) => { void rerun(sid, runId); } : undefined;
    const timeline = (
        <RunTimeline
            key={run.id}
            run={run}
            steps={steps}
            definition={definition}
            selectedStepId={step?.stepId || null}
            onSelectStep={pickStep}
            onViewCanvas={onViewCanvas}
            onRerunFromStep={resume}
            rerunBusyStepId={busyStepId}
            rerunError={rerunError}
        />
    );
    return (
        <RunSnapshot run={run} definition={definition} steps={rows} timeline={timeline}
            selection={selectedStepId} onSelect={pickStep} onExpand={onViewCanvas} rerunError={rerunError}>
            <RunIo
                key={`${run.id}:${step?.stepId}`}
                automationId={canEdit ? automationId : null}
                onOpenEditor={canEdit ? onOpenEditor : undefined}
                onRetry={resume}
                busy={!!busyStepId}
                readOnly={!canEdit}
                step={run.dataHidden && step ? { ...step, dataHidden: true } : step}
                label={step ? String(runStepLabel(labelById, step.stepId)) : ''}
                stepDef={step ? stepById.get(step.stepId) ?? null : null}
                labelById={labelById}
                typeById={typeById}
            />
        </RunSnapshot>
    );
}
