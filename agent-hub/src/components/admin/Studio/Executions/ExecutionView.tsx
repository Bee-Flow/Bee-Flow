import useConfirm from '@/components/shared/useConfirm';
import { confirmRetry } from '@/components/automation/Builder/runs/retryPrompt';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ExecutionBar, { type ExecutionRun } from './ExecutionBar';
import ExecutionFormAttach from './ExecutionFormAttach';
import RunProblemBanner from './RunProblemBanner';
import { stopDisplayedRun } from './runStop';
import SavedWaitPanel from '@/components/automation/Builder/runs/SavedWaitPanel';
import RunStepTimeline from './RunStepTimeline';
import useAutomationApi from '@/hooks/useAutomationApi';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import ApprovalActionBar from '@/components/automation/Builder/approvals/ApprovalActionBar';
import RunExecutionView from '@/components/automation/Builder/RunExecutionView';
import { useExecutionData, type RunDefinition, type StepRow } from './useExecutionData';
import { retriedRunId, type RetryResult } from '@/api/queries/automation/runs';

/**
 * Full-screen execution view: a top execution bar + a step-by-step TIMELINE
 * beside the run replayed on the read-only canvas. The timeline answers "in
 * what order, and where did it stop"; the canvas answers "where in the flow".
 * Selecting a step in either selects it in both (and in the URL's ?step=,
 * via onSelectStep).
 *
 * While the run is live, step data is polled + streamed so the canvas tints
 * in real time; the body is only REMOUNTED when the run id changes
 * (key={runId}) so live updates don't reset zoom/scroll.
 *
 * Retry/approve OPEN THE RUN THEY START (the server returns the child run)
 * instead of dumping the user back on the list to hunt for it. A run waiting
 * on a page or a decision offers "Answer this page" / "Decide", which attach
 * the builder's form test overlay to it (ExecutionFormAttach).
 */
interface ExecutionViewProps {
    runId: string;
    run?: ExecutionRun | null;
    scope: string;
    active?: boolean;
    onSelectStep?: ((stepId: string | null) => void) | null;
    onOpenEditor?: ((automationId: string) => void) | null;
    onOpenAnotherRun?: ((runId: string) => void) | null;
    initialStepId?: string | null;
    onBack: React.MouseEventHandler<HTMLButtonElement>;
}

export default function ExecutionView({
    runId, run: seed = null, scope, active = true,
    initialStepId = null, onSelectStep = null,
    onBack, onOpenEditor, onOpenAnotherRun = null,
}: ExecutionViewProps) {
    const { t } = useTranslation();
    const api = useAutomationApi();
    const { confirm, confirmDialog } = useConfirm();
    const { run, steps, definition, loading, loadError, stepError, refresh } = useExecutionData(api, runId, seed, active);
    const [notice, setNotice] = useState<string | null>(null);
    const [selectedStepId, setSelectedStepId] = useState(initialStepId || null);
    const selectStep = useCallback((sid: string | null) => {
        setSelectedStepId(sid);
        onSelectStep?.(sid);
    }, [onSelectStep]);
    // Adopt ?step= changes (Back/Forward).
    const lastInitialStepRef = useRef(initialStepId);
    useEffect(() => {
        if (initialStepId !== lastInitialStepRef.current) {
            lastInitialStepRef.current = initialStepId;
            setSelectedStepId(initialStepId || null);
        }
    }, [initialStepId]);

    const onRetry = async () => {
        if (!run?.automationId || !await confirmRetry(t, confirm, run)) return;
        const res = await api.retryRun(run.automationId, runId) as RetryResult | null;
        const childId = retriedRunId(res);
        if (childId && onOpenAnotherRun) { onOpenAnotherRun(childId); return; }
        setNotice(t('automation_library.retry_history', 'Check the run history for the new run.'));
        await refresh();
    };
    const onCancel = async () => {
        if (!run || run.canAct === false) return;
        try { await stopDisplayedRun(api, run); }
        finally { await refresh(); }
    };
    const onApprove = async (decision: string) => {
        if (run?.status !== 'awaiting_confirm') return;
        const result = await api.approveRun(runId, decision === 'reject' ? 'reject' : 'approve') as RetryResult | null;
        const childId = decision === 'approve' && retriedRunId(result);
        if (childId && onOpenAnotherRun) { onOpenAnotherRun(childId); return; }
        await refresh();
    };
    useEffect(() => {
        if (!notice) return;
        const id = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(id);
    }, [notice]);

    const awaitingApproval = React.useMemo(() => currentApproval(run, steps, definition), [run, steps, definition]);

    if (loadError && !run) {
        return (
            <div className="flex flex-col h-full min-h-0 items-center justify-center gap-2 px-6 text-center">
                <div className="text-sm text-[var(--text-primary)]">{t('studio_misc.runview.load_failed', "We couldn't load this run.")}</div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => void refresh()}
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition"
                    >
                        {t('studio_misc.runview.try_again', 'Try again')}
                    </button>
                    <button
                        type="button"
                        onClick={onBack}
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition"
                    >
                        {t('studio_misc.runview.back_to_runs', 'Back to Runs')}
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="relative flex flex-col h-full min-h-0">
            {confirmDialog}
            <ExecutionBar
                run={run && (loading || loadError) ? { ...run, canAct: false, canStart: false, canConfirm: false, canOpenEditor: false } : run}
                definition={definition}
                onBack={onBack}
                onRetry={onRetry}
                onCancel={onCancel}
                onApprove={onApprove}
                onOpenEditor={onOpenEditor}
                onOpenRun={onOpenAnotherRun}
            />
            {(loadError || stepError) && (
                <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2 text-sm text-[var(--warning-ink)] bg-amber-500/10">
                    {loadError
                        ? t('automation_library.stale_run', 'Could not refresh this run. Its status may have changed.')
                        : t('automation_library.stale_steps', 'Could not refresh the steps. The timeline may be incomplete.')}
                    <button type="button" className="shrink-0 underline underline-offset-2" onClick={() => void refresh()}>
                        {t('studio_misc.runview.try_again', 'Try again')}
                    </button>
                </div>
            )}
            {notice && (
                <div role="status" className="shrink-0 px-4 py-2 text-sm text-[var(--text-secondary)] border-b border-[var(--border-default)] bg-[var(--bg-secondary)]">
                    {notice}
                </div>
            )}
            <RunProblemBanner run={run} steps={steps} />
            {active && !loading && !loadError && run && <SavedWaitPanel run={run} />}
            {!loading && !loadError && <ExecutionFormAttach run={run} hasDecisionPanel={!!awaitingApproval} onChanged={refresh} />}
            {!loading && !loadError && run?.status === 'awaiting_approval' && awaitingApproval && (
                <div className="flex-shrink-0 border-b border-[var(--border-default)] overflow-y-auto max-h-[45%]">
                    {/* The SAME decision surface as the builder and the
                        Approvals section — question, extra answers, reason
                        required on reject. The bar's old naked buttons sent
                        no reason, which the server now (rightly) refuses. */}
                    <ApprovalActionBar
                        key={`${awaitingApproval.approvalId}:${awaitingApproval.stage}`}
                        runId={run.journeyRunId || run.id}
                        approvalId={awaitingApproval.approvalId}
                        stage={awaitingApproval.stage}
                        detailsMd={awaitingApproval.detailsMd}
                        canDecide={awaitingApproval.canDecide === true}
                        waitingOn={awaitingApproval.waitingOn ?? null}
                        isTest={awaitingApproval.isTest}
                        stepId={awaitingApproval.stepId}
                        prompt={awaitingApproval.prompt}
                        fields={awaitingApproval.fields}
                        onResolved={async (decision: string) => {
                            const fresh = await refresh();
                            const childId = fresh?.journeyRunId;
                            if (decision === 'approve' && childId && childId !== runId) onOpenAnotherRun?.(childId);
                        }}
                    />
                </div>
            )}
            <ExecutionViewSection steps={steps} definition={definition} selectedStepId={selectedStepId} selectStep={selectStep} run={run} runId={runId} loading={loading} t={t} />
        </div>
    );
}

function ExecutionViewSection({ steps, definition, selectedStepId, selectStep, run, runId, loading, t }: { steps: StepRow[]; definition: RunDefinition | null; selectedStepId: string | null; selectStep: (sid: string | null) => void; run: ExecutionRun | null; runId: string; loading: boolean; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; }) {
    return <div className="flex-1 min-h-0 flex">
        <aside className="w-[280px] flex-shrink-0 border-r border-[var(--border-default)] min-h-0">
            <RunStepTimeline
                steps={steps}
                definition={definition}
                selectedStepId={selectedStepId}
                onSelectStep={selectStep}
                runStatus={run?.status || null} />
        </aside>
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <RunExecutionView
                key={runId}
                definition={definition}
                steps={steps}
                selectedStepId={selectedStepId}
                onSelectStep={selectStep}
                emptyDefinitionMessage={loading ? t('studio_misc.runview.loading', 'Loading the run…') : t('studio_misc.runview.definition_unavailable', 'Definition unavailable for this run.')} />
        </div>
    </div>;
}

/** Render the active leg's snapshot even when the timeline has not arrived yet. */
function currentApproval(run: ExecutionRun | null, steps: StepRow[], definition: RunDefinition | null) {
    if (run?.status !== 'awaiting_approval' || run.dataHidden) return null;
    const request = run.pendingApproval;
    if (request) {
        const seat = request.waitingOn;
        return {
            ...request, stepId: request.stepId ?? run.awaitingStepId ?? undefined,
            waitingOn: seat ? { stageName: seat.stageName ?? null, seatCount: seat.seatCount ?? 0 } : null,
        };
    }
    return previousQuestion(run, steps, definition);
}

function previousQuestion(run: ExecutionRun, steps: StepRow[], definition: RunDefinition | null) {
    // A legacy response may carry a recorded question but no snapshot.
    // Never answer a step that stayed paused on a previous leg.
    const row = steps.findLast(st => st.status === 'awaiting_approval'
        && (!run.awaitingStepId || st.stepId === run.awaitingStepId));
    if (!row) return null;
    const defStep = (definition?.steps || []).find(ds => ds.id === row.stepId);
    return {
        stepId: row.stepId,
        approvalId: run.approvalId ?? undefined, stage: undefined, detailsMd: null,
        isTest: run.isTest, canDecide: false, waitingOn: null,
        prompt: row.output?.prompt || defStep?.prompt || '',
        fields: Array.isArray(defStep?.approval?.fields) ? defStep.approval.fields : null,
    };
}
