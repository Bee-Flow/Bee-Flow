// The builder's Runs tab (handoff 5, artboard 5c): the ONLY place that knows
// the run-list, facet, run-detail, retry and remind wire contracts for it.
//
// Field names follow the handoff-5 server contract (outcome, stepStatuses,
// startedBy, howStarted, isTest). Every one of them is optional here: rows
// written before the migration carry none of them, and the renderers fall
// back to status/summary/error/triggerKind.

import { useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, authFetch } from '@/utils/helpers';
import type { StepErrorInfo } from './runFailure';
import { AutomationRequestError } from './http';

type RunOutcomeCode =
    | 'success' | 'partial' | 'stopped_at' | 'waiting_approval' | 'waiting_form' | 'waiting_confirm' | 'cancelled';

interface RunOutcome {
    code: RunOutcomeCode | string;
    params?: Record<string, unknown> | null;
    /** The server's English sentence, for codes this build cannot phrase. */
    text?: string | null;
}

export interface RunRowData {
    id: string;
    automationId?: string;
    version?: number | null;
    status?: string | null;
    mode?: string | null;
    triggerKind?: string | null;
    triggerPayload?: unknown;
    rootStepId?: string | null;
    connectionsMode?: string | null;
    queuedAt?: string | null;
    queueWaitMs?: number | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    durationMs?: number | null;
    error?: string | null;
    errorClass?: string | null;
    summary?: string | null;
    outcome?: RunOutcome | null;
    stepsTotal?: number | null;
    stepsDone?: number | null;
    stepStatuses?: string[] | null;
    startedBy?: { id?: string | null; name?: string | null } | null;
    howStarted?: string | null;
    isTest?: boolean;
    /** The run's profile as stored (production | test | dry); null on a row from before it existed. */
    profile?: {
        kind?: string | null; effects?: string | null; copy?: string | null;
        origin?: string | null; stopAfterStepId?: string | null; pauses?: string | null;
    } | null;
    awaitingStepId?: string | null;
    awaitingStepExpiresAt?: string | null;
    journeyRunId?: string | null;
    parentRunId?: string | null;
    /** The pending approval a waiting run waits on (rows with status awaiting_*). */
    approvalId?: string | null;
    /** May the reader run it again? The server's answer (runAccess.ts); absent = not known. */
    canStart?: boolean | null;
    canAct?: boolean;
    canConfirm?: boolean;
    canEdit?: boolean;
    canOpenEditor?: boolean;
    dataHidden?: boolean;
}

export interface RunStepRecord {
    /** The run this row belongs to: a journey's later leg has its own. */
    runId?: string;
    stepId: string;
    parentStepId?: string | null;
    stepType?: string | null;
    skippedReason?: string | null;
    status?: string | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    durationMs?: number | null;
    input?: unknown;
    output?: unknown;
    error?: string | null;
    errorClass?: string | null;
    errorInfo?: StepErrorInfo | null;
    remediation?: string | null;
    /** Inputs whose mapping found nothing in this step (runs/bindingMisses.ts reads them). */
    bindingWarnings?: unknown;
    /** Which try of the step this row is (a retried step has several). */
    attempts?: number | null;
    /** The viewer may see that the step ran, not what it got (a run on its starter's own connections). */
    dataHidden?: boolean;
}

export interface RunStepsPayload {
    steps: RunStepRecord[];
    definition: unknown;
}

/** The status filter segment. */
export type RunStatusFilter = 'all' | 'failed' | 'waiting' | 'running';
/** The period dropdown, in hours (0 = everything the server keeps). */
export type RunPeriod = 24 | 168 | 720 | 0;

export interface RunListFilters {
    status: RunStatusFilter;
    period: RunPeriod;
    q: string;
    showTests: boolean;
}

export interface RunFacetCounts {
    all: number;
    failed: number;
    waiting: number;
    running: number;
}

const STATUS_SETS: Record<Exclude<RunStatusFilter, 'all'>, string[]> = {
    failed: ['error'],
    waiting: ['awaiting_approval', 'awaiting_confirm', 'awaiting_form', 'awaiting_time', 'awaiting_callback'],
    running: ['running', 'queued'],
};

export const runsKeys = {
    all: ['automation-runs'] as const,
    list: (automationId: string, f: RunListFilters) => ['automation-runs', 'list', automationId, f] as const,
    run: (runId: string) => ['automation-runs', 'run', runId] as const,
    steps: (runId: string) => ['automation-runs', 'steps', runId] as const,
};

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const res = await authFetch(`${API_BASE}/api/automation${path}`, { signal });
    if (!res.ok) throw new AutomationRequestError(`GET ${path} ${res.status}`, res.status, null);
    return await res.json() as T;
}

/** A refused request, with the server's error code (e.g. remind_rate_limited). */
export { AutomationRequestError as RunsRequestError };

async function postJson<T>(path: string, payload?: Record<string, string>): Promise<T> {
    const res = await authFetch(`${API_BASE}/api/automation${path}`, {
        method: 'POST',
        ...(payload && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    });
    if (!res.ok) {
        const body = await res.json().catch(() => null) as { code?: unknown } | null;
        throw new AutomationRequestError(`POST ${path} ${res.status}`, res.status, typeof body?.code === 'string' ? body.code : null);
    }
    return await res.json().catch(() => ({})) as T;
}

/** The `since` for a period, or undefined for "all". Exported for the test. */
function sinceFor(period: RunPeriod, now: number = Date.now()): string | undefined {
    if (!period) return undefined;
    return new Date(now - period * 3600 * 1000).toISOString();
}

/** The list query string for one filter set. Exported for the test. */
export function runListQuery(f: RunListFilters, now: number = Date.now(), limit = 100): string {
    const p = new URLSearchParams();
    p.set('limit', String(limit));
    if (f.status !== 'all') p.set('status', STATUS_SETS[f.status].join(','));
    const since = sinceFor(f.period, now);
    if (since) p.set('since', since);
    // Test-button runs, dry runs and step runs are all flagged isTest.
    if (!f.showTests) p.set('tests', 'exclude');
    const q = f.q.trim();
    if (q) p.set('q', q);
    return `?${p.toString()}`;
}

/** Status facet map → the four segment counts. Exported for the test. */
export function facetCounts(byStatus: Record<string, number> | null | undefined): RunFacetCounts {
    const s = byStatus || {};
    const sum = (keys: string[]) => keys.reduce((n, k) => n + (Number(s[k]) || 0), 0);
    return {
        all: Object.values(s).reduce((n, v) => n + (Number(v) || 0), 0),
        failed: sum(STATUS_SETS.failed),
        waiting: sum(STATUS_SETS.waiting),
        running: sum(STATUS_SETS.running),
    };
}

interface RunPage {
    runs?: RunRowData[];
    facets?: Partial<RunFacetCounts> & { byStatus?: Record<string, number> };
    nextCursor?: string | null;
}

function readCounts(f: RunPage['facets']): RunFacetCounts | undefined {
    if (!f) return undefined;
    if (f.byStatus) return facetCounts(f.byStatus);
    return { all: Number(f.all) || 0, failed: Number(f.failed) || 0, waiting: Number(f.waiting) || 0, running: Number(f.running) || 0 };
}

/** The first page carries counts for every status. Freeze the start of the
 * time window for the rest of the pages and deduplicate overlapping cursors. */
export function useRunList(automationId: string | null, filters: RunListFilters, enabled: boolean) {
    const query = useInfiniteQuery({
        queryKey: runsKeys.list(automationId || '', filters),
        initialPageParam: null as { cursor: string; at: number } | null,
        queryFn: async ({ signal, pageParam }) => {
            const at = pageParam?.at ?? Date.now();
            const cursor = pageParam ? `&cursor=${encodeURIComponent(pageParam.cursor)}` : '';
            const body = await getJson<RunPage>(
                `/${encodeURIComponent(automationId || '')}/runs${runListQuery(filters, at)}${cursor}`, signal,
            );
            return { at, rows: Array.isArray(body?.runs) ? body.runs : [], counts: readCounts(body?.facets), cursor: body?.nextCursor };
        },
        getNextPageParam: ({ cursor, at }, _pages, _last, params) =>
            cursor && !params.some(page => page?.cursor === cursor) ? { cursor, at } : undefined,
        enabled: enabled && !!automationId,
        retry: retryHistoryRead,
        staleTime: 10_000,
    });
    const data = useMemo(() => {
        if (!query.data) return undefined;
        const seen = new Map<string, RunRowData>();
        for (const page of query.data.pages) {
            for (const row of page.rows) if (!seen.has(row.id)) seen.set(row.id, row);
        }
        return Array.from(seen.values());
    }, [query.data]);
    const denied = query.error instanceof AutomationRequestError && [401, 403, 404].includes(query.error.status) ? query.error : null;
    return {
        data: denied ? undefined : data,
        facets: denied ? undefined : query.data?.pages[0]?.counts,
        isLoading: query.isLoading, isError: query.isError && (!query.isFetchNextPageError || !!denied),
        refetch: query.refetch, more: query.hasNextPage,
        paging: query.isFetchingNextPage, failedPage: query.isFetchNextPageError,
        next: () => { void query.fetchNextPage({ cancelRefetch: false }); },
        denied,
    };
}

function retryHistoryRead(failures: number, error: Error): boolean {
    // Don't retain the last successful data through a permission retry loop.
    if (error instanceof AutomationRequestError && error.status < 500) return false;
    return failures < 1;
}

export function useRun(runId: string | null, enabled: boolean, watch = false) {
    return useQuery<RunRowData, Error>({
        queryKey: runsKeys.run(runId || ''),
        refetchInterval: query => {
            if (query.state.error || !query.state.data) return false;
            const status = query.state.data.status || '';
            if (['awaiting_time', 'awaiting_callback'].includes(status)) return 10_000;
            return watch && ['queued', 'running'].includes(status) ? 1500 : false;
        },
        // GET /runs/:id answers { run }.
        queryFn: async ({ signal }) => {
            const body = await getJson<{ run?: RunRowData } | null>(`/runs/${encodeURIComponent(runId as string)}`, signal);
            if (!body?.run) throw new Error('run not found');
            return body.run;
        },
        enabled: enabled && !!runId,
        retry: retryHistoryRead,
    });
}

export function useRunSteps(runId: string | null, enabled: boolean) {
    return useQuery<RunStepsPayload, Error>({
        queryKey: runsKeys.steps(runId || ''),
        refetchInterval: query => query.state.data?.steps.some(step => ['awaiting_time', 'awaiting_callback'].includes(step.status || '')) ? 10_000 : false,
        queryFn: async ({ signal }) => {
            const body = await getJson<Partial<RunStepsPayload>>(`/runs/${encodeURIComponent(runId as string)}/steps`, signal);
            return { steps: Array.isArray(body?.steps) ? body.steps : [], definition: body?.definition ?? null };
        },
        enabled: enabled && !!runId,
        retry: retryHistoryRead,
    });
}

/** What the retry route answers: the new run, or `pending` while it starts. */
export interface RetryResult {
    runId?: string;
    run?: { id?: string } | null;
    pending?: boolean;
}

/** The new run's id from a retry answer, or null while it is still starting. */
export function retriedRunId(res: RetryResult | null | undefined): string | null {
    const id = res?.runId || res?.run?.id;
    return id ? String(id) : null;
}

/** Run again with the same input: works for any finished run. */
export function useRetryRun(automationId: string | null) {
    const qc = useQueryClient();
    return useMutation<RetryResult, Error, string>({
        mutationFn: (runId) => postJson(`/${encodeURIComponent(automationId as string)}/runs/${encodeURIComponent(runId)}/retry`, { respond: 'created' }),
        onSuccess: () => { qc.invalidateQueries({ queryKey: runsKeys.all }); },
    });
}

/**
 * Nudge whoever a waiting run waits on. List rows and GET /runs/:id carry the
 * pending approval's id (`approvalId`) on waiting runs.
 */
export function useRemindApproval() {
    const qc = useQueryClient();
    return useMutation<unknown, Error, RunRowData>({
        mutationFn: async (run) => {
            let approvalId = run.approvalId || null;
            if (!approvalId) {
                // A row read before its approval existed: ask the run itself.
                const body = await getJson<{ run?: RunRowData } | null>(`/runs/${encodeURIComponent(run.id)}`).catch(() => null);
                approvalId = body?.run?.approvalId || null;
            }
            if (!approvalId) throw new AutomationRequestError('no pending approval for this run', 404, 'approval_not_found');
            return postJson(`/approvals/${encodeURIComponent(approvalId)}/remind`);
        },
        onSuccess: () => { qc.invalidateQueries({ queryKey: runsKeys.all }); },
    });
}

/**
 * The step a failed run stopped at. The outcome names it on new rows; older
 * rows need the run's step records, read through the same cache the detail
 * pane uses.
 */
export function useFindFailedStep() {
    const qc = useQueryClient();
    return async (run: RunRowData): Promise<string | null> => {
        const named = run.outcome?.params?.stepId;
        if (named != null && named !== '') return String(named);
        try {
            const data = await qc.fetchQuery<RunStepsPayload>({
                queryKey: runsKeys.steps(run.id),
                queryFn: async ({ signal }) => {
                    const body = await getJson<Partial<RunStepsPayload>>(`/runs/${encodeURIComponent(run.id)}/steps`, signal);
                    return { steps: Array.isArray(body?.steps) ? body.steps : [], definition: body?.definition ?? null };
                },
            });
            const failed = data.steps.find(s => !s.parentStepId && (s.status === 'error' || s.status === 'failed'));
            return failed?.stepId || null;
        } catch {
            return null;
        }
    };
}
