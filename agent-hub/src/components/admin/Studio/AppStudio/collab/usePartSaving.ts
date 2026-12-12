// The editor's draft saved screen by screen when more than one person builds the app: the owner
// of an app with builders, and every builder. The session (partSession.ts) decides what to send;
// this hook loads it from GET /:id/draft, hands the autosave loop a saver, keeps the open
// conflicts (one per screen or action) and takes in what others saved: when told (a confirmed
// change), after a save that met newer saves, as soon as the page comes back into view, and every
// fifteen seconds while it is in view. A screen this tab saved that someone saved again since is
// said once (onReplaced). A person taken off the app's builders meanwhile hears it on the next
// save or read (`lostAccess`): nothing is retried that cannot work.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { collabApi } from './collabApi';
import { onDraftChanged } from './draftEvents';
import { isLostAccess } from './errorText';
import type { BuildPerson, BuildRole, HeldPart } from './collabApi';
import { PartSession, definitionCodec, remoteOfDraft } from './partSession';
import type { OpenConflict } from './partSession';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';

/** What the autosave loop reads from a save (studioAppsApi.saveDefinition answers the same keys). */
export interface SaveAnswer {
    ok: boolean;
    version?: number | string;
    warnings?: unknown[];
    repairs?: unknown[];
    adopt?: AppDefinition | null;
    held?: HeldPart[];
    partConflicts?: OpenConflict[];
    /** This person no longer builds the app (403 no_longer_builder). */
    lostAccess?: boolean;
    conflict?: boolean;
    currentVersion?: number | string | null;
    definition?: AppDefinition | null;
    invalid?: boolean;
    errors?: unknown[];
    managed?: { message?: string } | null;
    error?: string;
}

export type Saver = (def: AppDefinition, current: () => AppDefinition | null) => Promise<SaveAnswer>;

interface Inputs {
    appId: string | undefined;
    /** 'builder' when the editor was opened from the draft as a builder; else the owner. */
    role: BuildRole;
    definition: AppDefinition | null;
    dispatch: Dispatch<AppEditorAction>;
    /** The parts this tab saved that someone else saved again since, with who did. */
    onReplaced?: (replaced: Array<{ part: string; by: string | null }>, people: BuildPerson[]) => void;
}

/** How often an open editor reads what others saved, while its page is in view. */
export const DRAFT_POLL_MS = 15_000;

const loadFailed = (err: unknown): void => { void err; };

/**
 * What others saved comes in: a change the owner confirmed elsewhere (the list of pending changes)
 * at once, the rest as soon as the page comes back into view (another tab or window was in front:
 * the person reads what changed before they edit again), and every DRAFT_POLL_MS while it is in view.
 */
function useDraftUpdates(appId: string | undefined, active: boolean, refresh: () => Promise<void>): void {
    useEffect(() => {
        if (!appId || !active) return undefined;
        return onDraftChanged(appId, () => { refresh().catch(loadFailed); });
    }, [appId, active, refresh]);
    useEffect(() => {
        if (!appId || !active) return undefined;
        const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
        const timer = setInterval(() => { if (visible()) refresh().catch(loadFailed); }, DRAFT_POLL_MS);
        const back = () => { if (visible()) refresh().catch(loadFailed); };
        document.addEventListener('visibilitychange', back);
        window.addEventListener('focus', back);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', back);
            window.removeEventListener('focus', back);
        };
    }, [appId, active, refresh]);
}

/** A refusal that says this person no longer builds the app (thrown, or a save's answer with its body): kept, and said by the editor. */
function useLostAccess() {
    const [lostAccess, setLostAccess] = useState(false);
    const noteLost = useCallback((err: unknown): boolean => {
        if (!isLostAccess(err)) return false;
        setLostAccess(true);
        return true;
    }, []);
    return { lostAccess, noteLost };
}

export function usePartSaving({ appId, role, definition, dispatch, onReplaced }: Inputs) {
    const defRef = useRef(definition);
    useEffect(() => { defRef.current = definition; });
    const replacedRef = useRef(onReplaced);
    useEffect(() => { replacedRef.current = onReplaced; });
    const peopleRef = useRef<BuildPerson[]>([]);
    const sessionRef = useRef<PartSession<AppDefinition> | null>(null);
    const [active, setActive] = useState(false);
    const [people, setPeople] = useState<BuildPerson[]>([]);
    const [conflicts, setConflicts] = useState<OpenConflict[]>([]);
    const { lostAccess, noteLost } = useLostAccess();

    const show = useCallback((next: AppDefinition, version?: number) => {
        if (next === defRef.current) return;
        dispatch({ type: 'set_definition', definition: next, ...(version !== undefined ? { version } : {}) });
    }, [dispatch]);

    // Take in what others saved: every part not edited here comes from the server.
    const refresh = useCallback(async () => {
        const session = sessionRef.current;
        if (!session || !appId) return;
        const read = await collabApi.getDraft(appId).catch((err: unknown) => { if (noteLost(err)) return null; throw err; });
        if (!read) return;
        const remote = remoteOfDraft(read);
        const cur = defRef.current;
        const replaced = session.replacedIn(remote, cur ?? undefined);
        if (cur) show(session.sync(cur, remote), remote.version);
        if (replaced.length) replacedRef.current?.(replaced, peopleRef.current);
    }, [appId, show, noteLost]);

    useEffect(() => {
        if (!appId) return undefined;
        let alive = true;
        const opened = defRef.current;
        const session = new PartSession(definitionCodec, {
            save: (saves) => collabApi.saveDraftParts(appId, saves),
            read: async () => remoteOfDraft(await collabApi.getDraft(appId)),
        });
        // An owner alone keeps the whole-definition save; the draft is read only when others build too.
        collabApi.listBuilders(appId).then(async (builders) => {
            const list = Array.isArray(builders.people) ? builders.people : [];
            if (alive) { setPeople(list); peopleRef.current = list; }
            if (role !== 'builder' && !list.some((p) => p.role === 'builder')) return;
            const remote = remoteOfDraft(await collabApi.getDraft(appId));
            if (!alive) return;
            const merged = session.reseed(opened ?? remote.doc, remote, defRef.current ?? remote.doc);
            sessionRef.current = session;
            show(merged, remote.version);
            setActive(true);
        }).catch((err: unknown) => { if (alive) noteLost(err); });
        return () => { alive = false; sessionRef.current = null; setActive(false); };
    }, [appId, role, show, noteLost]);

    // Someone who no longer builds the app reads nothing more: every read would be refused.
    useDraftUpdates(appId, active && !lostAccess, refresh);

    const saver = useCallback<Saver>(async (def, current) => {
        const session = sessionRef.current;
        if (!session) return { ok: false, error: 'Saving failed.' };
        const out = await session.save(def, () => current() ?? def);
        if (!('partConflicts' in out) && !('adopt' in out)) return { ...out, ok: false, ...(noteLost(out) ? { lostAccess: true } : {}) };
        if (out.stale) refresh().catch(loadFailed);
        if (out.ok) return { ok: true, version: out.version, warnings: out.warnings, repairs: out.repairs, adopt: out.adopt, held: out.held };
        setConflicts(out.partConflicts);
        return { ok: false, partConflicts: out.partConflicts, adopt: out.adopt, held: out.held, version: out.version, error: out.error };
    }, [refresh, noteLost]);

    /** Take theirs (the editor shows it at once) or keep mine (the next save sends it on top of theirs). */
    const resolveConflict = useCallback((part: string, keep: 'theirs' | 'mine'): boolean => {
        const session = sessionRef.current;
        const conflict = conflicts.find((c) => c.part === part);
        if (!session || !conflict) return false;
        const edit = session.resolve(conflict, keep);
        setConflicts((list) => list.filter((c) => c.part !== part));
        const cur = defRef.current;
        if (edit && cur) show(definitionCodec.apply(cur, [edit]));
        return keep === 'mine';
    }, [conflicts, show]);

    /** After the whole draft was set from elsewhere (a version restore, an AI turn): start again from it. */
    const reseed = useCallback((saved: AppDefinition | null | undefined) => {
        const session = sessionRef.current;
        if (!session || !appId || !saved) return;
        collabApi.getDraft(appId).then((draft) => {
            if (sessionRef.current !== session) return;
            const cur = defRef.current ?? saved;
            show(session.reseed(saved, remoteOfDraft(draft), cur), Number(draft.version) || undefined);
        }).catch(loadFailed);
    }, [appId, show]);

    /** Close the list without deciding: the parts come back with the next save. */
    const dismissConflicts = useCallback(() => setConflicts([]), []);

    return { active, saver: active ? saver : null, people, conflicts, resolveConflict, dismissConflicts, reseed, refresh, lostAccess };
}

type PartSaving = ReturnType<typeof usePartSaving>;
