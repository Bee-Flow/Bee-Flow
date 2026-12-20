import { useCallback, useEffect, useRef, useState } from 'react';
import { WAITING_RUN_STATUSES } from '@/components/automation/Builder/runs/runPhase';
import { effectiveRunScope } from './runScope';
import { mergeRunEvent, startedOutsideFilter, type RunStreamEvent } from './runListEvents';
import { useExecutionPages } from './useExecutionPages';
import useAutomationApi from '@/hooks/useAutomationApi';
import scopedStorage from '@/utils/scopedStorage';
import type { FacetQuery, RunQuery } from '@/hooks/useAutomationApi';
import type { NowRunningFacets } from '../Runs/nowRunning';
import type { RunLogRow } from './runLogSentence';
import { logger } from '@/utils/logger';

export { mergeRunEvent } from './runListEvents';

// Date-range chip → hours (0 = all time).
const RANGE_HOURS: Record<string, number> = { '24h': 24, '7d': 168, '30d': 720, all: 0 };

// The chip values this UI can produce — also the allow-list for what may come
// back OUT of storage. Everything else is treated as never stored.
const STATUS_FILTERS = new Set(['all', 'running', 'awaiting', 'cancelled', 'error', 'success']);
const MODE_FILTERS = new Set(['live', 'dry_run', 'both']);

// Map a status filter chip to the server status set. Closed on both ends:
// an unknown chip value maps to "no filter" rather than being forwarded to
// the server verbatim.
export function statusFilterToServer(status: string) {
    if (!status || status === 'all') return undefined;
    if (status === 'running') return ['running', 'queued'];
    if (status === 'awaiting') return [...WAITING_RUN_STATUSES];
    if (status === 'cancelled') return ['cancelled'];
    if (status === 'error' || status === 'success') return [status];
    return undefined;
}

/** The run log's filter chips, as the hook holds (and persists) them. */
export interface ExecutionFilters {
    status: string;
    range: string;
    trigger: string | null;
    automationId: string | null;
    mode: string;
}

/** The facet counts: the chips' status and trigger breakdown, and the "Now running" rollups. */
export type RunFacets = NowRunningFacets & {
    status?: Record<string, number>;
    triggerKind?: Record<string, number>;
};

function testSelection(scope: string, mode: string) {
    // All runs of a reusable Step are tests.
    if (scope === 'step' || mode === 'both') return undefined;
    return mode === 'dry_run' ? 'only' : 'exclude';
}

const DEFAULT_FILTERS: ExecutionFilters = { status: 'all', range: '24h', trigger: null, automationId: null, mode: 'live' };

/**
 * Validate a stored filter blob field by field — key AND value. Spreading
 * parsed JSON into state let unknown keys live forever (every setFilters
 * re-serialised them) and let unknown values leak into server queries. Only
 * the fields below, with a value this build understands, survive; anything
 * else falls back to DEFAULT_FILTERS via the merge. Returns null when there
 * is nothing valid to adopt. Never throws.
 */
export function sanitizeStoredFilters(raw: Record<string, unknown> | null | undefined) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Partial<ExecutionFilters> = {};
    if (typeof raw.status === 'string' && STATUS_FILTERS.has(raw.status)) out.status = raw.status;
    if (typeof raw.range === 'string' && Object.prototype.hasOwnProperty.call(RANGE_HOURS, raw.range)) out.range = raw.range;
    if (typeof raw.mode === 'string' && MODE_FILTERS.has(raw.mode)) out.mode = raw.mode;
    if (raw.mode === 'test') out.mode = 'dry_run'; // value used by earlier filter storage
    if (typeof raw.trigger === 'string' && raw.trigger) out.trigger = raw.trigger;
    if (typeof raw.automationId === 'string' && raw.automationId) out.automationId = raw.automationId;
    return Object.keys(out).length ? out : null;
}

/**
 * List-data hook for the executions table: cursor pagination, server-side
 * filters, facet counts, and live-event merging. De-dupes by run id and keeps
 * the list sorted newest-first so a live event and a later page can't double.
 *
 * scope: 'global' | 'automation' | 'step'. For automation/step the list is
 * fixed to that id; for global the user can filter by automation.
 *
 * runScope: 'mine' (default) | 'org' — WHOSE runs, a different question from
 * WHICH (see runScope.js). It is a PROP rather than one of the persisted
 * filters below on purpose: the filter blob is per-scope browser state that
 * outlives a permission, and a scope that could be restored from it would
 * quietly re-widen a list after the permission behind it was taken away. The
 * owning screen holds it, and every fetch below re-derives it through
 * effectiveRunScope so a stray 'org' cannot reach a per-automation surface.
 */
interface UseExecutionsArgs {
    scope: string;
    automationId?: string | null;
    stepId?: string | null;
    runScope?: string;
    pageSize?: number;
    enabled?: boolean;
}

export default function useExecutions({ scope, automationId, stepId, runScope = 'mine', pageSize = 50, enabled = true }: UseExecutionsArgs) {
    const api = useAutomationApi();
    const [facets, setFacets] = useState<RunFacets | null>(null);
    const [filters, setFiltersState] = useState<ExecutionFilters>(DEFAULT_FILTERS);

    // Filters persist per scope — closing a run must not reset a
    // failures-last-7-days view someone set up. Rehydrated in an EFFECT, not
    // the lazy initializer: scopedStorage is a no-op until setCurrentUser has
    // run, and child effects fire before the parent's on first hydration.
    const [hydratedScope, setHydratedScope] = useState<string | null>(null);
    useEffect(() => {
        let active = true;
        queueMicrotask(() => {
            if (!active) return;
            const stored = sanitizeStoredFilters(scopedStorage.getJSON<Record<string, unknown>>(`runsFilters.${scope}`, null));
            setFiltersState(stored ? { ...DEFAULT_FILTERS, ...stored } : DEFAULT_FILTERS);
            setHydratedScope(scope);
        });
        return () => { active = false; };
    }, [scope]);
    const ready = enabled && hydratedScope === scope;
    const setFilters = useCallback((updater: ExecutionFilters | ((prev: ExecutionFilters) => ExecutionFilters)) => {
        setFiltersState(prev => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            try { scopedStorage.setItem(`runsFilters.${scope}`, JSON.stringify(next)); } catch (err) { logger.debug('quota', err); }
            return next;
        });
    }, [scope]);

    // Re-derived on every render rather than trusted as passed: 'org' is only
    // ever available on the global surface (runScope.js rule 2).
    const activeRunScope = effectiveRunScope(scope, runScope);

    const scopedAutomationId = scope === 'global' ? (filters.automationId || undefined) : (automationId || stepId);

    // 'dry_run' is the existing picker value for Tests only. Execution
    // mode alone cannot identify tests made through live connections.
    const tests = testSelection(scope, filters.mode);

    // Build the server query from the active filters.
    const fetchPage = useCallback((cursor: string | null) => {
        const q: RunQuery = { limit: pageSize };
        if (cursor) q.cursor = cursor;
        const status = statusFilterToServer(filters.status);
        if (status) q.status = status;
        if (filters.trigger) q.trigger = filters.trigger;
        if (scopedAutomationId) q.automationId = scopedAutomationId;
        const hrs = RANGE_HOURS[filters.range] ?? 24;
        if (hrs > 0) q.since = new Date(Date.now() - hrs * 3600 * 1000).toISOString();
        if (tests) q.tests = tests;
        // The org list is its own endpoint (403 without manage_automations,
        // 403 with no organisation) and it never silently narrows — so a
        // refusal surfaces on the error banner, where it belongs, instead of
        // becoming a shorter list nobody questions.
        if (scope === 'global') return activeRunScope === 'org' ? api.listOrgRuns(q) : api.listRecentRuns(q);
        if (scope === 'step') return api.listStepRuns(stepId as string, q);
        return api.listRuns(automationId as string, q);
    }, [api, scope, automationId, stepId, activeRunScope, filters, scopedAutomationId, pageSize, tests]);

    const { rows, setRows, loading, loadingMore, loadMoreFailed, error, hasMore, loadMore, reload } = useExecutionPages(fetchPage, ready);
    const [revision, setRevision] = useState(0);
    const refresh = useCallback(() => {
        setRevision(n => n + 1);
        return reload();
    }, [reload]);

    // Facet counts for the chips (status/trigger breakdown within the date +
    // automation context). Best-effort — chips fall back to no counts on error.
    // NOT keyed on rows.length: that re-ran an unbounded server scan on every
    // appended page. The server clamps `range` to 720h — sending more is a
    // silent no-op, so the "All" chip keeps 720 and the bar labels it.
    useEffect(() => {
        if (!ready) return undefined;
        let alive = true;
        const range = RANGE_HOURS[filters.range] ?? 24;
        const query: FacetQuery = {
            range: range || 720,
            automationId: scopedAutomationId ?? undefined,
            tests,
        };
        queueMicrotask(() => {
            if (!alive) return;
            const ask = activeRunScope === 'org' ? api.getOrgRunFacets(query) : api.getRunFacets(query);
            // Never retain counts from another scope after a failed read.
            ask.then(r => { if (alive) setFacets((r as { facets?: RunFacets | null }).facets || null); })
                .catch(() => { if (alive) setFacets(null); });
        });
        return () => { alive = false; };
    }, [api, filters.range, tests, scopedAutomationId, ready, activeRunScope, revision]);

    // Run events are deliberately small: the up-to-date outcome, badges,
    // facet counts and runs newly entering a filter come from the server.
    // Coalesce bursts into at most one read per interval.
    const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (pending.current) clearTimeout(pending.current);
        pending.current = null;
    }, [enabled, refresh]);

    // Merge a live SSE event into the list. Respects the active filters so a
    // just-started run that doesn't match the status filter isn't injected.
    const applyEvent = useCallback((type: string, raw: unknown) => {
        const data = raw as RunStreamEvent | null | undefined;
        if (!enabled || !data?.runId || !type.startsWith('run.')) return;
        if (scopedAutomationId && data.automationId && data.automationId !== scopedAutomationId) return;
        if (type === 'run.started' && startedOutsideFilter(data, filters.trigger, tests)) return;

        const runId = data.runId;
        const statuses = statusFilterToServer(filters.status);
        setRows(prev => {
            const next = mergeRunEvent(prev, type, data, runId, filters.status);
            if (next === prev || !statuses) return next;
            const rowId = data.rootRunId || runId;
            return next.filter(row => row.id !== rowId || statuses.includes(row.status || ''));
        });
        if (!pending.current) pending.current = setTimeout(() => {
            pending.current = null;
            void refresh();
        }, 1500);
    }, [enabled, filters.status, filters.trigger, tests, scopedAutomationId, refresh, setRows]);

    // Optimistic patch for ⋯ row actions.
    const patchRow = useCallback((id: string, partial: Partial<RunLogRow>) => {
        setRows(prev => prev.map(r => (r.id === id ? { ...r, ...partial } : r)));
    }, [setRows]);

    return {
        rows, loading, loadingMore, loadMoreFailed, error, hasMore,
        loadMore, refresh,
        filters, setFilters,
        facets, applyEvent, patchRow,
        scopedAutomationId,
        // What the list ACTUALLY fetched, not what the caller asked for.
        runScope: activeRunScope,
    };
}
