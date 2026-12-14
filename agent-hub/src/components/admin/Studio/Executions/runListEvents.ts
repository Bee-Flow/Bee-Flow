import type { RunLogRow } from './runLogSentence';

/** A live run event, as the stream delivers it. */
export interface RunStreamEvent {
    runId?: string;
    rootRunId?: string | null;
    automationId?: string;
    status?: string;
    title?: string;
    kind?: string;
    triggerKind?: string;
    mode?: string;
    isTest?: boolean;
    at?: string;
    durationMs?: number | null;
    error?: string | null;
    errorClass?: string | null;
}

function startedRun(data: RunStreamEvent, runId: string): RunLogRow {
    return {
        id: runId,
        journeyRunId: runId,
        automationId: data.automationId,
        automationTitle: data.title || null,
        automationKind: data.kind || 'automation',
        triggerKind: data.triggerKind || null,
        mode: data.mode || 'live',
        isTest: data.isTest ?? data.mode === 'dry_run',
        status: data.status || 'running',
        startedAt: data.at || new Date().toISOString(),
        durationMs: null,
    };
}

/**
 * Fold one live run event into the list (pure). `run.started` updates the
 * row it addresses or injects a stub at the top when the status filter can
 * show a running row; `run.finished` / `run.failed` patch an existing row.
 */
export function mergeRunEvent(prev: RunLogRow[], type: string, data: RunStreamEvent, runId: string, statusFilter: string): RunLogRow[] {
    // Events carry the LEG that fired them, but the list shows journeys: a
    // automation continued after a form pause runs in a child the table never
    // lists. Address the head, and never inject a leg as a row of its own —
    // its head is already there and would otherwise be duplicated.
    const rowId = data.rootRunId || runId;
    const isContinuation = !!data.rootRunId && data.rootRunId !== runId;

    const idx = prev.findIndex(r => r.id === rowId);
    if (type === 'run.started') {
        const statusOk = statusFilter === 'all' || statusFilter === 'running';
        if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], journeyRunId: runId, status: data.status || 'running' };
            return next;
        }
        if (!statusOk || isContinuation) return prev; // don't inject a running row into a non-running filter, and never a leg
        return [startedRun(data, runId), ...prev];
    }
    // run.finished / run.failed → patch an existing row's terminal state.
    if (idx < 0) return prev;
    const next = [...prev];
    next[idx] = {
        ...next[idx],
        journeyRunId: runId,
        status: data.status || next[idx].status,
        // A leg reports its OWN duration; the row measures the whole
        // journey, so only a self-contained run may set it here. The
        // next refetch carries the journey total either way.
        durationMs: isContinuation ? next[idx].durationMs : (data.durationMs ?? next[idx].durationMs),
        error: data.error ?? next[idx].error,
        errorClass: data.errorClass ?? next[idx].errorClass,
    };
    return next;
}

/**
 * Continuations inherit the root's trigger. A scheduled run resumed from
 * a form must still update its existing row under the schedule filter.
 */
export function startedOutsideFilter(data: RunStreamEvent, trigger: string | null, tests: 'only' | 'exclude' | undefined) {
    if (data.rootRunId && data.rootRunId !== data.runId) return false;
    if (trigger && data.triggerKind !== trigger) return true;
    const trial = data.isTest ?? data.mode === 'dry_run';
    return tests === 'only' ? !trial : tests === 'exclude' && trial;
}
