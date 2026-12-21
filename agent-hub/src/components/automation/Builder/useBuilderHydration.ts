import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { FlowDefinition } from './flow/types';
import type { RowAnswer } from './unwrapRow';
import type { BuilderSnapshot } from '@/hooks/builderStream';
import type { AutomationBuilderState } from '@/hooks/useAutomationBuilderStream';
import { useBuilderSessionSnapshotRead } from '@/api/queries/builderSessionSnapshot';
import { logger } from '@/utils/logger';

/**
 * The persisted row behind the builder — an automation, or a reusable Step.
 * Only what the shell reads off it is named; the server owns the rest.
 */
export interface AutomationRow {
    id?: string;
    draftRevision?: string;
    myRole?: string | null;
    builderSession?: BuilderSnapshot | null;
    definitionRedacted?: boolean;
    version?: number;
    liveVersion?: number | null;
    title?: string;
    definition?: FlowDefinition | null;
    isActive?: boolean;
    isDraft?: boolean;
    triggerType?: string;
    [key: string]: unknown;
}

export interface BuilderHydration {
    serverAutomation: AutomationRow | null | undefined;
    setServerAutomation: Dispatch<SetStateAction<AutomationRow | null | undefined>>;
    /** True once the snapshot fetch has settled — the last-run restore waits for it. */
    hasHydrated: boolean;
    loadProblem: 'denied' | 'failed' | null;
    retryLoad: () => void;
    /**
     * Set when the server answered that these are the steps of a Cowork task (404 `automation_cowork_owned`):
     * the task's id for its owner, '' when the answer named none. null for every other automation.
     */
    coworkItemId: string | null;
}

/** The code the server answers on the steps Cowork made for one of its tasks. */
const COWORK_OWNED_CODE = 'automation_cowork_owned';

/** The task a refusal of Cowork's own steps points at: its id, '' when it names none; null for any other error. */
export function coworkItemOf(err: unknown): string | null {
    const e = err as { code?: unknown; refusal?: { coworkItemId?: unknown } | null } | null;
    if (!e || e.code !== COWORK_OWNED_CODE) return null;
    return typeof e.refusal?.coworkItemId === 'string' ? e.refusal.coworkItemId : '';
}

export interface UseBuilderHydrationOptions {
    state: AutomationBuilderState;
    automationId?: string | null;
    /** api.getAutomation or api.getStep, picked by the caller from `isStep`. */
    apiGetOne: (id: string) => Promise<unknown>;
    /** Peels the `{ automation }` / `{ step }` envelope off a response. */
    unwrapRow: (body: RowAnswer | null | undefined) => AutomationRow | null | undefined;
    isStep: boolean;
    hydrate: (snapshot: BuilderSnapshot | null | undefined) => void;
    hydrateLastRun: (automationId?: string | null) => void;
    onAutomationIdResolved?: ((automationId: string) => void) | null;
}

/**
 * The server's own copy of this automation, and what it takes to come back to a
 * builder that was left open: the row behind the header, the builder-session
 * snapshot that restores the chat and the draft, and the last run that gives
 * the edges their chips back.
 *
 * Run data is deliberately absent from the snapshot (step outputs reach
 * hundreds of KB and the server already stores them), which is why the last
 * run is fetched separately and never clobbers live rows.
 */
export default function useBuilderHydration({
    state, automationId, apiGetOne, unwrapRow, isStep, hydrate, hydrateLastRun, onAutomationIdResolved,
}: UseBuilderHydrationOptions): BuilderHydration {
    const [serverAutomation, setRow] = useState<AutomationRow | null | undefined>(null);
    const [loadProblem, setLoadProblem] = useState<BuilderHydration['loadProblem']>(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const writeSequence = useRef(0);
    const setServerAutomation: BuilderHydration['setServerAutomation'] = useCallback(next => {
        writeSequence.current++;
        setRow(next);
    }, []);
    const retryLoad = useCallback(() => {
        setRow(null);
        setLoadProblem(null);
        setLoadAttempt(n => n + 1);
    }, []);
    const [hasHydrated, setHasHydrated] = useState(false);
    const [coworkItemId, setCoworkItemId] = useState<string | null>(null);

    // A GET started before a PUT must not set the row or revision back.
    // Read once per run, not once for every progress event.
    const aid = state.automationId || automationId;
    useEffect(() => {
        if (!aid) return;
        const sequence = writeSequence.current;
        let alive = true;
        apiGetOne(aid).then(d => {
            if (!alive || writeSequence.current !== sequence) return;
            const row = unwrapRow(d as RowAnswer | null | undefined);
            if (row?.id !== aid) { setLoadProblem('failed'); return; }
            setLoadProblem(row.definitionRedacted ? 'denied' : null);
            setRow(row);
        }).catch((err: unknown) => {
            if (!alive || writeSequence.current !== sequence) return;
            const item = coworkItemOf(err);
            if (item !== null) { setCoworkItemId(item); return; }
            const status = (err as { status?: number } | null)?.status;
            if (status === 403 || status === 404) { setRow(null); setLoadProblem('denied'); }
            else setLoadProblem('failed');
        });
        return () => { alive = false; };
    }, [aid, apiGetOne, unwrapRow, loadAttempt, state.dryRun?.id, state.finalizedId, state.metadataSeq, state.lastDone]);

    // Report the resolved automation id upward so the parent can reflect it in
    // the URL path. Covers the lazy-create flow where a brand-new automation
    // only gets an id after the first save (chat turn or visual edit).
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (aid) onAutomationIdResolved?.(aid);
    }, [state.automationId, automationId, onAutomationIdResolved]);

    // The editor response includes the owner's session. The graph on that
    // same row is authoritative, even if an old snapshot says otherwise.
    // Only older APIs without the field need an extra read.
    const readSnapshot = useBuilderSessionSnapshotRead<BuilderSnapshot>();
    useEffect(() => {
        if (!aid || hasHydrated || serverAutomation?.id !== aid || loadProblem) return;
        let alive = true;
        async function restoreSnapshot(row: AutomationRow) {
            if (!isStep && automationId) {
                try {
                    const snapshot = 'builderSession' in row ? row.builderSession : await readSnapshot(automationId);
                    if (alive && snapshot) hydrate({ ...snapshot, draft: undefined });
                } catch (err) { logger.debug('silent — snapshot is optional', err); }
            }
            if (alive) setHasHydrated(true);
        }
        void restoreSnapshot(serverAutomation);
        return () => { alive = false; };
    }, [aid, automationId, hasHydrated, isStep, readSnapshot, serverAutomation, hydrate, loadProblem]);

    // Run data lives only in memory; the snapshot deliberately excludes it
    // (step outputs can be 256 KB each and the server already stores them).
    // Restore the LAST run lazily so edge chips, real samples and the pin
    // button survive a refresh. hydrateLastRun never clobbers live rows.
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (!aid || !hasHydrated) return;
        hydrateLastRun(aid);
    }, [state.automationId, automationId, hasHydrated, hydrateLastRun]);

    return { serverAutomation, setServerAutomation, hasHydrated, coworkItemId, loadProblem, retryLoad };
}
