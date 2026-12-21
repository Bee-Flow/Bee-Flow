import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { errorStatus } from '@/utils/caughtError';
import type { AppDefinition } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import { librariesOf, withLibraries } from './libraryApi';
import { buildCode, fetchCodeOverview, type CodeBuildOutcome, type CodeOverview, type CodePin } from './appCodeApi';

/**
 * The build state of the app's code as the editor holds it: the build the DRAFT pins
 * (`definition.code.build`, saved or not), not the one the stored definition pins. A Build puts
 * its pin in the draft at once and the autosave stores it later; asking for the draft's build
 * means the panel shows the build that just ran, and the canvas, which draws from the draft too,
 * agrees with it.
 *
 *   codeOverviewKey(appId, build)   the query key; every key of the app starts with ['app-code', appId]
 *   draftBuildOf(definition)        the build the draft pins, or null
 *   withBuildPin(definition, pin)   the draft with a build's pin, keeping the organisation's `off`
 *   useCodeBuildState(appId)        the overview for the draft's build; asked again at once after a
 *                                   data model save in this editor (followModelSaves), and now and
 *                                   then while the app declares code components, for a save made
 *                                   elsewhere. A refusal (the uniform 404 a builder who is not the
 *                                   owner gets) is not asked again
 *   useAdoptCurrentBuild(appId)     when the draft's build is stale or gone and the product has the
 *                                   one to take over (built after a model save, or the stored pin),
 *                                   the draft takes its pin
 *   useRunCodeBuild(appId, overview) builds the working tree (with other pins on the organisation's libraries when asked) and puts its pin in the draft as it is
 *                                   when the build answers; the build state shows the outcome at once
 *   declaresCode(definition)        whether the app declares any code component
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** How often the build state is asked again while the app has code components (a model save elsewhere makes it stale). */
export const CODE_STATE_REFRESH_MS = 20_000;

export function codeOverviewKey(appId: string | null, build: string | null): unknown[] {
    return ['app-code', appId, build ?? 'stored'];
}

function draftBuildOf(definition: unknown): string | null {
    const code = isObj(definition) && isObj(definition.code) ? definition.code : null;
    return code && typeof code.build === 'string' ? code.build : null;
}

export const declaresCode = (definition: unknown): boolean => isObj(definition) && isObj(definition.codeComponents) && Object.keys(definition.codeComponents).length > 0;

/** The draft with a build's pin in `code`, keeping the organisation's `off` the server set and the pins on libraries (the pin's own win). */
export function withBuildPin(definition: AppDefinition, pin: CodePin): AppDefinition {
    const code = isObj(definition.code) ? definition.code : {};
    const libraries = pin.libraries ?? (isObj(code.libraries) ? code.libraries : undefined);
    return { ...definition, code: { ...(typeof code.off === 'string' ? { off: code.off } : {}), ...(libraries ? { libraries } : {}), ...pin, ...(libraries ? { libraries } : {}) } };
}

/** The query key the editor's table list lives under (bi/useAppTables.ts); the tables panel refetches it after every model save. */
const TABLES_KEY = 'studio-app-tables';

/**
 * Ask for the build state again whenever the app's table list is (re)loaded: the tables panel
 * reloads it after every data model save, the safe change and a restore (tables/TablesManager.tsx
 * refetchSaved), and the builder pane after an AI turn. A build made for the old model is then
 * never shown as green until the next poll.
 */
function followModelSaves(client: QueryClient, appId: string): () => void {
    return client.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const key = event.query.queryKey;
        if (key[0] === TABLES_KEY && key[1] === appId) void client.invalidateQueries({ queryKey: ['app-code', appId] });
    });
}

/** A 4xx is an answer (the uniform 404 of a builder who is not the owner): not tried again. */
export function retriesCodeState(count: number, err: unknown): boolean {
    const status = errorStatus(err);
    return !(typeof status === 'number' && status >= 400 && status < 500) && count < 2;
}

/** How often the build state is asked again: only while the app declares code and the last ask did not fail. */
export function codeStatePoll(polls: boolean, status: string): number | false {
    return polls && status !== 'error' ? CODE_STATE_REFRESH_MS : false;
}

export function useCodeBuildState(appId: string | null) {
    const { definition } = useAppEditor();
    const client = useQueryClient();
    const build = draftBuildOf(definition);
    const polls = declaresCode(definition);
    useEffect(() => (appId ? followModelSaves(client, appId) : undefined), [client, appId]);
    return useQuery<CodeOverview>({
        queryKey: codeOverviewKey(appId, build),
        queryFn: () => fetchCodeOverview(appId as string, build),
        enabled: !!appId,
        retry: retriesCodeState,
        refetchInterval: (query) => codeStatePoll(polls, query.state.status),
    });
}

/**
 * Pin the current build in the draft once the product made it: the draft's own build was made for
 * another data model, and the overview names the stored build that matches the model now. Not
 * during an AI turn (the turn owns the draft then); the autosave stores the pin like any edit.
 */
export function useAdoptCurrentBuild(appId: string | null, overview: CodeOverview | undefined): void {
    const { definition, dispatch, streamLock } = useAppEditor();
    const current = overview?.stale ? overview.current ?? null : null;
    const draftBuild = draftBuildOf(definition);
    // The overview is about the draft's build, or the draft's build is gone (no build, the stored pin as current).
    const aboutDraft = overview?.build ? overview.build.buildId === draftBuild : !!draftBuild;
    const target = current && current.pin.build !== draftBuild && aboutDraft ? current.pin : null;
    useEffect(() => {
        if (!appId || !target || !definition || streamLock) return;
        dispatch({ type: 'set_definition', definition: withBuildPin(definition, target) });
    }, [appId, target, definition, dispatch, streamLock]);
}

const NO_OVERVIEW: CodeOverview = { off: null, files: [], components: [], build: null, stale: false, current: null };

/**
 * Build the working tree and pin the outcome in the draft (a failed build pins no bundle, so
 * nothing draws from it). The draft taken is the one when the build answers: an edit made while it
 * ran survives the pin.
 */
export function useRunCodeBuild(appId: string | null, overview: CodeOverview | undefined, keepPreview = false): (libraries?: Record<string, string>) => Promise<CodeBuildOutcome> {
    const client = useQueryClient();
    const { definition, dispatch } = useAppEditor();
    const latest = useRef(definition);
    useLayoutEffect(() => { latest.current = definition; }, [definition]);
    return useCallback(async (libraries?: Record<string, string>) => {
        if (!appId) throw new Error('No app to build.');
        // The pins of the draft (or the ones this build moves them to): the build reads them from here, not from the stored draft.
        const start = latest.current;
        const pins = libraries ?? librariesOf(start);
        const out = await buildCode(appId, start || libraries ? pins : undefined);
        const summary = { buildId: out.buildId, status: out.status, diagnostics: out.diagnostics, createdAt: null, artifact: out.pin.bundle ?? null };
        client.setQueryData<CodeOverview>(codeOverviewKey(appId, out.buildId), { ...(overview ?? NO_OVERVIEW), build: summary, stale: false, current: null });
        const now = latest.current;
        // The visual editor keeps the working preview on a failed refresh. Never replace
        // a newer build (e.g. another edit made while the assistant was updating it).
        const adopt = !keepPreview || (out.status === 'ok' && draftBuildOf(start) === draftBuildOf(now));
        if (now && adopt) dispatch({ type: 'set_definition', definition: withBuildPin(withLibraries(now, pins), out.pin) });
        void client.invalidateQueries({ queryKey: ['app-code', appId] });
        if (out.status === 'ok' && !adopt) throw new Error('Another component revision is already in the draft.');
        return out;
    }, [appId, client, dispatch, overview, keepPreview]);
}
