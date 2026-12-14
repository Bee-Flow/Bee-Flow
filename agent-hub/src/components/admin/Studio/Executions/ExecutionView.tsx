import React, { useCallback, useEffect, useRef, useState } from 'react';
import ExecutionBar, { type ExecutionRun } from './ExecutionBar';
import ExecutionFormAttach from './ExecutionFormAttach';
import RunProblemBanner from './RunProblemBanner';
import RunStepTimeline from './RunStepTimeline';
import useRunStream from './useRunStream';
import useAutomationApi from '@/hooks/useAutomationApi';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import ApprovalActionBar from '@/components/automation/Builder/approvals/ApprovalActionBar';
import RunExecutionView from '@/components/automation/Builder/RunExecutionView';
import type { ApprovalField } from '../Approvals/ApprovalDecisionControls';
import type { DiagramDefinition, DiagramStep } from '@/components/automation/Builder/flow/diagramPaneTypes';
import type { ErrorInfoLike } from './runLogSentence';
import { logger } from '@/utils/logger';

/** The definition snapshot the run ran: its triggers, and the steps whose approval asks questions. */
interface RunDefinition extends DiagramDefinition {
    steps?: Array<DiagramStep & { prompt?: string; approval?: { fields?: ApprovalField[] | null } | null }>;
}

/** A step row, with the question a paused approval recorded on it. */
type StepRow = {
    stepId: string;
    parentStepId?: string | null;
    stepType?: string;
    status?: string;
    durationMs?: number | null;
    error?: string;
    errorInfo?: ErrorInfoLike | null;
    input?: unknown;
    output?: { prompt?: string } | null;
    [key: string]: unknown;
};

/** A live event of the run stream. */
interface RunEventData {
    runId?: string;
}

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
    const [run, setRun] = useState<ExecutionRun | null>(seed && seed.id === runId ? seed : null);
    const [steps, setSteps] = useState<StepRow[]>([]);
    const [definition, setDefinition] = useState<RunDefinition | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<Error | null>(null);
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
            // eslint-disable-next-line react-hooks/set-state-in-effect -- adopting external navigation
            setSelectedStepId(initialStepId || null);
        }
    }, [initialStepId]);

    const loadRun = useCallback(async () => {
        try {
            // GET /runs/:id answers { run }; a bare row is read as it is.
            const body = await api.getRun(runId) as ExecutionRun & { run?: ExecutionRun };
            setRun(prev => ({ ...(prev || {}), ...(body?.run ?? body) }));
            setLoadError(null);
        } catch (e) {
            // Swallowing this used to leave a run view with NO bar and NO way
            // out — the only back button lived on the bar, which never
            // rendered without a run.
            setLoadError(e as Error);
        }
    }, [api, runId]);

    // Debounced step loader: live SSE events arrive in bursts (step.started +
    // step.finished per step) and each used to fire its own full fetch.
    const stepsTimerRef = useRef<NodeJS.Timeout>(null);
    const fetchSteps = useCallback(async () => {
        try {
            const d = await api.getRunSteps(runId) as { steps?: StepRow[]; definition?: RunDefinition | null };
            setSteps(d.steps || []);
            setDefinition(d.definition || null);
        } catch (err) { logger.debug('keep the last good data', err); }
    }, [api, runId]);
    const loadSteps = useCallback(() => {
        if (stepsTimerRef.current) return; // one fetch per 750ms window
        stepsTimerRef.current = setTimeout(() => {
            stepsTimerRef.current = null;
            fetchSteps();
        }, 750);
    }, [fetchSteps]);
    useEffect(() => () => { if (stepsTimerRef.current) clearTimeout(stepsTimerRef.current); }, []);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        Promise.all([loadRun(), fetchSteps()]).finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [loadRun, fetchSteps]);

    const running = run?.status === 'running' || run?.status === 'queued';

    // Poll step data while running (step-level fallback alongside the SSE stream).
    useEffect(() => {
        if (!running || !active) return undefined;
        const t = setInterval(loadSteps, 1500);
        return () => clearInterval(t);
    }, [running, active, loadSteps]);

    // Live events for THIS run only.
    useRunStream({
        enabled: !!running && active,
        automationId: run?.automationId || null,
        onResume: () => { void loadRun(); loadSteps(); },
        onEvent: (type, data) => {
            if ((data as RunEventData | null)?.runId && (data as RunEventData).runId !== runId) return;
            if (type === 'step.started' || type === 'step.finished') loadSteps();
            else if (type === 'run.finished' || type === 'run.failed' || type === 'run.waiting') { loadRun(); loadSteps(); }
        },
    });

    // Retry STARTS a new run and opens it — it used to bounce back to the
    // list, leaving the user to guess which row was theirs.
    const onRetry = async () => {
        const res = await api.retryRun((run as ExecutionRun).automationId as string, runId) as { run?: { id?: string } } | null;
        const childId = res?.run?.id;
        if (childId && onOpenAnotherRun) { onOpenAnotherRun(childId); return; }
        setNotice("Started — it's running now");
        loadRun(); loadSteps();
    };
    const onCancel = async () => { await api.cancelRun(runId); loadRun(); };
    const onApprove = async (decision: string) => {
        if (run?.status !== 'awaiting_confirm') return;
        await api.approveRun(runId, decision === 'reject' ? 'reject' : 'approve');
        await Promise.all([loadRun(), fetchSteps()]);
    };

    const awaitingApproval = React.useMemo(() => currentApproval(run, steps, definition), [run, steps, definition]);

    if (loadError && !run) {
        return (
            <div className="flex flex-col h-full min-h-0 items-center justify-center gap-2 px-6 text-center">
                <div className="text-sm text-[var(--text-primary)]">{t('studio_misc.runview.load_failed', "We couldn't load this run.")}</div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => { setLoadError(null); setLoading(true); Promise.all([loadRun(), fetchSteps()]).finally(() => setLoading(false)); }}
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
            <ExecutionBar
                run={run}
                definition={definition}
                onBack={onBack}
                onRetry={onRetry}
                onCancel={onCancel}
                onApprove={onApprove}
                onOpenEditor={onOpenEditor}
                onOpenRun={onOpenAnotherRun}
            />
            {notice && (
                <div className="flex-shrink-0 px-4 py-2 text-xs text-emerald-700 dark:text-emerald-300 border-b border-[var(--border-default)] bg-emerald-500/5">
                    {notice}
                </div>
            )}
            <RunProblemBanner run={run} steps={steps} />
            <ExecutionFormAttach run={run} hasDecisionPanel={!!awaitingApproval} onChanged={() => { loadRun(); fetchSteps(); }} />
            {run?.status === 'awaiting_approval' && awaitingApproval && (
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
                            if (decision === 'approve') {
                                await Promise.all([loadRun(), fetchSteps()]);
                                // GET /runs/:id answers { run }; a bare row is read as it is.
                                const body = await api.getRun(runId).catch(() => null) as (ExecutionRun & { run?: ExecutionRun }) | null;
                                const childId = (body?.run ?? body)?.journeyRunId;
                                if (childId && childId !== runId && onOpenAnotherRun) onOpenAnotherRun(childId);
                            } else {
                                await Promise.all([loadRun(), fetchSteps()]);
                            }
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
