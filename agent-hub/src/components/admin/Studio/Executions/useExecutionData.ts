import { useCallback, useEffect, useRef, useState } from 'react';
import { isRunningRun, isWaitingRun } from './runStop';
import type { ExecutionRun } from './ExecutionBar';
import type useAutomationApi from '@/hooks/useAutomationApi';
import useRunStream from './useRunStream';
import type { ApprovalField } from '../Approvals/ApprovalDecisionControls';
import type { DiagramDefinition, DiagramStep } from '@/components/automation/Builder/flow/diagramPaneTypes';
import type { ErrorInfoLike } from './runLogSentence';
import { logger } from '@/utils/logger';

/** The definition snapshot the run ran: its triggers, and the steps whose approval asks questions. */
export interface RunDefinition extends DiagramDefinition {
    steps?: Array<DiagramStep & { prompt?: string; approval?: { fields?: ApprovalField[] | null } | null }>;
}

/** A step row, with the question a paused approval recorded on it. */
export type StepRow = {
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

type Api = ReturnType<typeof useAutomationApi>;
type ReadError = Error & { status?: number };

function revoked(error: ReadError | null) {
    return !!error?.status && [401, 403, 404, 410].includes(error.status);
}

/** A run may move between steps while the previous read is still in flight. */
export function useExecutionData(api: Api, runId: string, seed: ExecutionRun | null, active: boolean) {
    const [run, setRun] = useState<ExecutionRun | null>(seed?.id === runId ? seed : null);
    const [steps, setSteps] = useState<StepRow[]>([]);
    const [definition, setDefinition] = useState<RunDefinition | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<ReadError | null>(null);
    const [stepError, setStepError] = useState<ReadError | null>(null);
    const reads = useRef({ run: 0, steps: 0 });
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const loadRun = useCallback(async () => {
        const version = ++reads.current.run;
        try {
            const body = await api.getRun(runId) as ExecutionRun & { run?: ExecutionRun };
            if (version !== reads.current.run) return null;
            const next = body?.run ?? body;
            // A fresh answer replaces all action rights and decision data. Only
            // keep the stable identity that older server responses may omit.
            setRun(prev => ({ ...next, automationId: next.automationId ?? prev?.automationId }));
            setLoadError(null);
            return next;
        } catch (error) {
            if (version === reads.current.run) setLoadError(error as ReadError);
            return null;
        }
    }, [api, runId]);

    const fetchSteps = useCallback(async () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        const version = ++reads.current.steps;
        try {
            const body = await api.getRunSteps(runId) as { steps?: StepRow[]; definition?: RunDefinition | null };
            if (version !== reads.current.steps) return;
            setSteps(body.steps || []);
            setDefinition(body.definition || null);
            setStepError(null);
        } catch (error) {
            if (version !== reads.current.steps) return;
            setStepError(error as ReadError);
            logger.debug('Failed to load run steps', error);
        }
    }, [api, runId]);
    const queueSteps = useCallback(() => {
        if (!timer.current) timer.current = setTimeout(fetchSteps, 750);
    }, [fetchSteps]);
    const refresh = useCallback(async () => {
        const [fresh] = await Promise.all([loadRun(), fetchSteps()]);
        return fresh;
    }, [loadRun, fetchSteps]);

    useEffect(() => {
        const issued = reads.current;
        let alive = true;
        // A remount in StrictMode can retire this view before the first read.
        queueMicrotask(() => {
            if (alive) void refresh().then(() => { if (alive) setLoading(false); });
        });
        return () => {
            alive = false;
            issued.run++;
            issued.steps++;
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
        };
    }, [refresh]);

    // A previous response may contain a private decision, inputs and outputs.
    // Hide both halves even when only one endpoint has reported the revocation.
    const unavailable = revoked(loadError) || revoked(stepError);
    useWatchExecution({ active, run, runId, unavailable, refresh, loadRun, queueSteps });
    const restricted = unavailable || run?.dataHidden;
    return {
        run: unavailable ? null : run,
        steps: restricted ? [] : steps,
        definition: restricted || run?.canOpenEditor === false ? null : definition,
        loading, loadError: unavailable ? loadError || stepError : loadError, stepError, refresh,
    };
}

interface WatchExecution {
    active: boolean;
    run: ExecutionRun | null;
    runId: string;
    unavailable: boolean;
    refresh: () => Promise<ExecutionRun | null>;
    loadRun: () => Promise<ExecutionRun | null>;
    queueSteps: () => void;
}

function useWatchExecution({ active, run, runId, unavailable, refresh, loadRun, queueSteps }: WatchExecution) {
    const running = isRunningRun(run);
    const waiting = isWaitingRun(run) || run?.status === 'awaiting_confirm';
    const watching = (running || waiting) && active && !unavailable;
    const { state } = useRunStream({
        enabled: watching,
        automationId: run?.automationId || null,
        onResume: () => { void refresh(); },
        onEvent: (type, data) => {
            const id = (data as RunEventData | null)?.runId;
            if (!id || (id !== runId && id !== run?.journeyRunId)) return;
            if (type === 'step.started' || type === 'step.finished') queueSteps();
            if (type === 'run.finished' || type === 'run.failed' || type === 'run.waiting' || type === 'run.started') {
                void loadRun();
                queueSteps();
            }
        },
    });

    // A sparse refresh covers events that arrived before subscribing, older
    // runs outside the SSE fallback's first page, and decisions by a colleague.
    // Waiting for a person never requires repeated downloads of all outputs.
    useEffect(() => {
        if (!watching || state === 'paused') return;
        const check = async () => {
            if (document.hidden) return;
            const latest = await loadRun();
            if (latest && (running || latest.status !== run?.status || latest.journeyRunId !== run?.journeyRunId)) queueSteps();
        };
        const id = setInterval(check, waiting ? 20_000 : state === 'live' ? 12_000 : 5_000);
        return () => clearInterval(id);
    }, [watching, state, loadRun, queueSteps, waiting, running, run?.status, run?.journeyRunId]);
}
