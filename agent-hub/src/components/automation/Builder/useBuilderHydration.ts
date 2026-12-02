import { useEffect, useState } from 'react';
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
    /**
     * Set when the server answered that these are the steps of a Cowork task (404 `automation_cowork_owned`):
     * the task's id for its owner, '' when the answer named none. null for every other automation.
     */
    coworkItemId: string | null;
}

/** The code the server answers on the steps Cowork made for one of its tasks. */
export const COWORK_OWNED_CODE = 'automation_cowork_owned';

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
    const [serverAutomation, setServerAutomation] = useState<AutomationRow | null | undefined>(null);
    const [hasHydrated, setHasHydrated] = useState(false);
    const [coworkItemId, setCoworkItemId] = useState<string | null>(null);

    // Refetched on every dry run and finalize — and on every `metadata`
    // event (state.metadataSeq): the header shows the server row's title, and
    // until this an automation the model named mid-build, or the server named at
    // the end of a turn, read "Untitled automation" up top until a reload.
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (!aid) return;
        let alive = true;
        apiGetOne(aid).then(d => { if (alive) setServerAutomation(unwrapRow(d as RowAnswer | null | undefined)); }).catch((err: unknown) => {
            // Cowork's own steps open no builder; any other failure leaves the row as it was.
            const item = coworkItemOf(err);
            if (alive && item !== null) setCoworkItemId(item);
        });
        return () => { alive = false; };
    }, [state.automationId, automationId, state.dryRun, state.finalizedId, state.metadataSeq]); // eslint-disable-line

    // Report the resolved automation id upward so the parent can reflect it in
    // the URL path. Covers the lazy-create flow where a brand-new automation
    // only gets an id after the first save (chat turn or visual edit).
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (aid) onAutomationIdResolved?.(aid);
    }, [state.automationId, automationId, onAutomationIdResolved]);

    // One-shot snapshot rehydration. On mount with an existing automation
    // id, fetch the latest builder-session snapshot and hydrate so the
    // chat panel + draft + summary survive a refresh or SSE drop.
    // Steps have no AI-chat builder session to rehydrate (v1 visual build):
    // they count as hydrated at once (during render, no extra pass).
    if (isStep && (state.automationId || automationId) && !hasHydrated) setHasHydrated(true);
    const readSnapshot = useBuilderSessionSnapshotRead<BuilderSnapshot>();
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (!aid || hasHydrated || isStep) return;
        let alive = true;
        (async () => {
            try {
                const snapshot = await readSnapshot(aid);
                if (!alive) return;
                if (snapshot) hydrate(snapshot);
            } catch (err) { logger.debug('silent — snapshot is optional', err); }
            if (alive) setHasHydrated(true);
        })();
        return () => { alive = false; };
    }, [state.automationId, automationId, hasHydrated, hydrate, isStep, readSnapshot]);

    // Run data lives only in memory; the snapshot deliberately excludes it
    // (step outputs can be 256 KB each and the server already stores them).
    // Restore the LAST run lazily so edge chips, real samples and the pin
    // button survive a refresh. hydrateLastRun never clobbers live rows.
    useEffect(() => {
        const aid = state.automationId || automationId;
        if (!aid || !hasHydrated) return;
        hydrateLastRun(aid);
    }, [state.automationId, automationId, hasHydrated, hydrateLastRun]);

    return { serverAutomation, setServerAutomation, hasHydrated, coworkItemId };
}
