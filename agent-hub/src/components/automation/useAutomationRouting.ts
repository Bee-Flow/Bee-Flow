import { useCallback, useEffect, useEffectEvent, useRef } from 'react';
import type { BuilderUrlState } from './Builder/useBuilderTabUrl';
import type { AutomationListRow } from './useAutomationLibrary';
import { draftTestOf } from '../admin/Studio/AutomationsStudio/overviewModel';
import { buildStudioSearch } from '../admin/Studio/studioRoutes';

/** Only seed an explicit library action, never a history update, route
 * change or run picked by the person. The URL takes over once adopted. */
export function historyRun(rows: AutomationListRow[], id: string | null, tab: string | null, requested: string | null = null, view: string | null = null) {
    if (view || requested || !id || tab !== 'history') return requested;
    return draftTestOf(rows.find(row => row.id === id))?.id ?? null;
}

const blockKey = (id: string | null) => id ? `steps/${id}` : null;
const automationKey = (id: string | null, scope: string | null) => id && scope ? `${id}/${scope}` : id;

export interface AutomationRouting {
    /** Called by BuilderShell whenever the user drills into or out of a flowlet. */
    handleScopeChange: (scopeKey: string | null) => void;
    pushBuilderState: (state?: Partial<BuilderUrlState>) => void;
}

export interface UseAutomationRoutingOptions {
    /** The automation id in the path. */
    initialTaskId: string | null;
    initialFlowletKey: string | null;
    initialStepId: string | null;
    initialBuilderView?: string | null;
    initialRunId?: string | null;
    initialRunStepId?: string | null;
    /** Only the Studio shell owns the onNavigate → history bridge. */
    embedded: boolean;
    onNavigate: ((path: string, opts?: { replace?: boolean }) => void) | null | undefined;
    automations: AutomationListRow[];
    selectedAutomationId: string | null;
    builderAutomationId: string | null;
    /** Bridges the gap while a brand-new draft has no id of its own yet. */
    liveAutomationId: string | null;
    builderStepId: string | null;
    /** A Library 'View runs' opens the view at mount; it is not a later tab change. */
    builderInitialTab: 'history' | null;
    /** The `?from=` trail this builder was opened on — it rides every push. */
    activeFromToken: string | null;
    setBuilderAutomationId: (id: string | null) => void;
    setBuilderStepId: (id: string | null) => void;
    setOpeningBuilder: (opening: boolean) => void;
    setLiveAutomationId: (id: string | null) => void;
}

/**
 * The URL is the record of what is open, in both directions: a deep link or a
 * back/forward lands on the right automation, and opening one writes the path
 * that would bring you back. `lastRouteRef` is the single reconciliation
 * point — every push records what it sent so the reconcile can tell its own
 * echo from a genuine external change.
 */
export default function useAutomationRouting({
    initialTaskId, initialFlowletKey, initialStepId, embedded, onNavigate,
    initialBuilderView, initialRunId, initialRunStepId,
    automations, selectedAutomationId, builderAutomationId, liveAutomationId,
    builderStepId, builderInitialTab, activeFromToken,
    setBuilderAutomationId, setBuilderStepId, setOpeningBuilder, setLiveAutomationId,
}: UseAutomationRoutingOptions): AutomationRouting {
    const lastRouteRef = useRef<string | null>(null);
    const lastQueryRef = useRef<string | null>(null);

    // Deduplication ends when the shell adopts a query (also on browser
    // Back). Reopening the same run must be able to push its URL again.
    useEffect(() => { lastQueryRef.current = null; }, [initialBuilderView, initialRunId, initialRunStepId]);

    // Report local changes only when the chosen item changes. On a direct
    // link the designer initially has no selection. Report that initial
    // (empty) selection before adopting the URL so it cannot overwrite it.
    const publishSelection = useEffectEvent(() => {
        if (!embedded || !onNavigate) return;
        const key = builderStepId === null ? selectedAutomationId : blockKey(builderStepId);
        const previous = lastRouteRef.current;
        if (key === previous) return;
        // A flowlet belongs to the same automation; a change to the scope
        // alone is handled below, never a request to return to the root.
        if (key && previous?.startsWith(`${key}/`)) return;
        lastRouteRef.current = key;
        lastQueryRef.current = null;
        const query = builderInitialTab === 'history'
            ? buildStudioSearch({ view: 'runs', runId: historyRun(automations, selectedAutomationId, builderInitialTab) })
            : '';
        onNavigate(key ? `studio/automations/${key}${query}` : 'studio/automations');
    });
    useEffect(() => { publishSelection(); }, [embedded, selectedAutomationId, builderStepId]);

    // Treat blocks and automations as mutually exclusive on every browser
    // Back/Forward, not just on first load. An echo of our own navigation
    // must not remount a new draft when its server id arrives.
    const urlId = initialTaskId === 'new' ? null : initialTaskId;
    const urlKey = blockKey(initialStepId) || automationKey(urlId, initialFlowletKey);
    const available = !urlId || automations.some(a => a.id === urlId);
    const adoptRoute = useEffectEvent(() => {
        if (!available || urlKey === lastRouteRef.current) return;
        lastRouteRef.current = urlKey;
        lastQueryRef.current = null;
        setBuilderStepId(initialStepId);
        setBuilderAutomationId(initialStepId ? null : urlId);
        setOpeningBuilder(false);
    });
    useEffect(() => { adoptRoute(); }, [urlKey, available]);

    // Push the FLOWLET scope to the URL. Called by BuilderShell whenever the
    // user drills into / out of a flowlet. Imperative (not an effect) so the id
    // portion stays put and there's no lag while BuilderShell settles its scope.
    const handleScopeChange = useCallback((scopeKey: string | null) => {
        if (!embedded || !onNavigate) return;
        const id = builderAutomationId || liveAutomationId;
        if (!id) return; // no automation to anchor the scope to yet
        const key = automationKey(id, scopeKey);
        if (key === lastRouteRef.current) return;
        lastRouteRef.current = key;
        onNavigate(`studio/automations/${key}`);
    }, [embedded, onNavigate, builderAutomationId, liveAutomationId]);

    // `liveAutomationId` only bridges the gap while a brand-new draft has no id
    // in `builderAutomationId` yet. Clear it whenever builderAutomationId changes
    // (open another, or close) so a stale id can't linger in the path.
    useEffect(() => {
        setLiveAutomationId(null);
    }, [builderAutomationId, setLiveAutomationId]);

    // Push the builder's QUERY state (?view/run/step) to the URL. Imperative,
    // like handleScopeChange — and it must NOT write lastRouteRef: that ref
    // holds the PATH descriptor and four string comparisons depend on its
    // format. The path suffix is reused verbatim ('<id>', '<id>/<flowlet>',
    // 'steps/<id>') so a query push never clobbers a flowlet drill.
    const pushBuilderState = useCallback((
        { view = null, runId = null, stepId = null, replace = false }: Partial<BuilderUrlState> = {},
    ) => {
        if (!embedded || !onNavigate) return;
        // `from` is never passed IN — it is the trail this builder was opened
        // on, not part of the state BuilderShell reports. It rides along on
        // every push so a view switch cannot drop it.
        const search = buildStudioSearch({ view, runId, stepId, from: activeFromToken });
        const suffix = lastRouteRef.current
            || (builderStepId ? `steps/${builderStepId}` : (builderAutomationId || liveAutomationId || null));
        // Two editors may report the same tab. Deduplicate only the same URL.
        const target = suffix ? `studio/automations/${suffix}${search}` : `studio/automations${search}`;
        if (target === lastQueryRef.current) return;
        lastQueryRef.current = target;
        onNavigate(target, { replace });
    }, [embedded, onNavigate, builderStepId, builderAutomationId, liveAutomationId, activeFromToken]);

    return { handleScopeChange, pushBuilderState };
}
