/**
 * A publication that waits for its check, followed by the editor header, so the person hears how it
 * ended even with the publish dialog closed (server: GET /:id/golive/waiting, appStudio/goLive/
 * waitingPublication.mts). While it waits the header shows that the check runs and how far it is;
 * when it ends the header says it: a toast, and the publish state of the app is read again when it
 * went live, or a "Not published" badge with the sentence why when it did not.
 *
 * It follows after the dialog's Publish was told to wait (`follow`), and when the editor opens on
 * an app whose publication still waits. A refusal that came while the editor was closed is said
 * when it opens, once (`seen` remembers the ends this browser said). A publication the server no
 * longer knows, or whose check no longer runs for a while, ended without a word from the server:
 * the header says the check stopped and to publish again, never nothing. `dismiss` clears an end
 * once the person has seen it (the dialog closed on it, or a later publication went through).
 * Publishing is the owner's (collab/buildRights.ts `publish`): for a builder the editor asks nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { waitingApi as defaultApi } from '../../tests/goLiveApi';
import type { RoundProgress, WaitingApi, WaitingPublication } from '../../tests/goLiveApi';
import { sayMsg } from '../../tests/sayMsg';
import { useMayDo } from '../../collab/buildRights';

export interface PendingPublication {
    /** The waiting publication, or how it ended; null when there is none. */
    status: WaitingPublication | null;
    round: RoundProgress | null;
    /** The header reads the server every few seconds. */
    following: boolean;
}

export interface PendingPublicationControls extends PendingPublication {
    /** Publish was told to wait: follow it from now on; `onPublished` runs once if it goes live. */
    follow: (then?: { onPublished?: () => unknown }) => void;
    /** The person has seen how it ended. */
    dismiss: () => void;
}

/** The ends this browser has said, per app (by when they ended), so a reopened editor does not say one twice. */
export interface SeenEnds {
    get(appId: string): string | null;
    /** False when the browser refused to keep it (private mode): the end is then said again next time. */
    set(appId: string, endedAt: string): boolean;
}

const SEEN_PREFIX = 'studio-golive-seen-end:';

const localSeenEnds: SeenEnds = {
    get: (appId) => { try { return globalThis.localStorage?.getItem(SEEN_PREFIX + appId) ?? null; } catch { return null; } },
    set: (appId, endedAt) => {
        try {
            globalThis.localStorage?.setItem(SEEN_PREFIX + appId, endedAt);
            return true;
        } catch {
            return false;
        }
    },
};

const NONE: PendingPublication = { status: null, round: null, following: false };

/** How long a waiting publication may go without a running check before the header says it stopped. */
const IDLE_GRACE_MS = 60_000;

/** The end of a publication the server stopped telling about: the check stopped, publish again. */
function interrupted(since: string | undefined, t: TranslateFn): WaitingPublication {
    const now = new Date().toISOString();
    const text = t('studio_golive.waiting_interrupted', 'The check stopped before its end, so the app was not published. Publish again to try once more.');
    return { state: 'refused', since: since ?? now, endedAt: now, msg: { key: 'studio_golive.waiting_interrupted' }, text };
}

type Said = { t: TranslateFn; onPublished?: () => void };

export function usePendingPublication({ appId, t, onPublished, api = defaultApi, intervalMs = 2_500, graceMs = IDLE_GRACE_MS, seen = localSeenEnds }: {
    appId: string | undefined;
    t: TranslateFn;
    /** It went live: read the app again, so the header's publish state is right. */
    onPublished?: () => void;
    api?: WaitingApi;
    intervalMs?: number;
    /** How long a waiting publication may go without a running check (tests shorten it). */
    graceMs?: number;
    seen?: SeenEnds;
}): PendingPublicationControls {
    const [state, setState] = useState<PendingPublication>(NONE);
    const said = useRef<Said>({ t, onPublished });
    useEffect(() => { said.current = { t, onPublished }; }, [t, onPublished]);
    // What the dialog asked to do once the publication goes live (its Nextcloud menu choice).
    const then = useRef<(() => unknown) | null>(null);
    // Set by `follow`: the answer of the opening read no longer decides what is shown.
    const followed = useRef(false);
    const seenRef = useRef(seen);
    useEffect(() => { seenRef.current = seen; }, [seen]);
    const publishes = useMayDo('publish');

    /** Says how it ended, once: a toast, the app read again when it went live. */
    const sayEnd = useCallback((id: string, status: WaitingPublication, round: RoundProgress | null) => {
        setState({ status, round, following: false });
        seenRef.current.set(id, status.endedAt ?? status.since);
        const sentence = sayMsg(said.current.t, status.msg, status.text);
        const after = then.current;
        then.current = null;
        if (status.state === 'published') {
            toast.success(sentence);
            // What the dialog asked for once live (its menu choice) first, then the app is read again.
            const { onPublished: reread } = said.current;
            void Promise.resolve(after?.()).catch(() => {}).finally(() => reread?.());
        } else {
            toast.error(sentence);
        }
    }, []);

    // The editor opens: follow a publication that still waits, and say a refusal nobody heard yet.
    useEffect(() => {
        if (!appId || !publishes) return undefined;
        let alive = true;
        followed.current = false;
        api.waiting(appId).then((r) => {
            if (!alive || followed.current || !r.waiting) return;
            if (r.waiting.state === 'waiting') setState({ status: r.waiting, round: r.round, following: true });
            else if (r.waiting.state === 'refused' && seenRef.current.get(appId) !== (r.waiting.endedAt ?? r.waiting.since)) sayEnd(appId, r.waiting, r.round);
        }).catch(() => {});
        return () => { alive = false; };
    }, [appId, api, sayEnd, publishes]);

    useEffect(() => {
        if (!appId || !state.following) return undefined;
        let alive = true;
        // One read at a time, and one end: a slow answer never says the end twice.
        let busy = false;
        let over = false;
        let idleSince: number | null = null;
        const tick = async () => {
            if (busy || over) return;
            busy = true;
            let r: Awaited<ReturnType<WaitingApi['waiting']>>;
            try { r = await api.waiting(appId); } catch { return; } finally { busy = false; }
            if (!alive || over) return;
            const end = (status: WaitingPublication) => { over = true; sayEnd(appId, status, r.round); };
            // None (the server restarted and forgot it): it did not go live.
            if (!r.waiting) { end(interrupted(undefined, said.current.t)); return; }
            if (r.waiting.state !== 'waiting') { end(r.waiting); return; }
            // It waits, but no check runs for it any more: after a while that is an end too.
            idleSince = r.round?.running ? null : (idleSince ?? Date.now());
            if (idleSince !== null && Date.now() - idleSince > graceMs) { end(interrupted(r.waiting.since, said.current.t)); return; }
            setState({ status: r.waiting, round: r.round, following: true });
        };
        void tick();
        const timer = setInterval(() => { void tick(); }, intervalMs);
        return () => { alive = false; clearInterval(timer); };
    }, [appId, api, intervalMs, graceMs, state.following, sayEnd]);

    const follow = useCallback((next?: { onPublished?: () => unknown }) => {
        then.current = next?.onPublished ?? null;
        followed.current = true;
        setState({ status: null, round: null, following: true });
    }, []);
    const dismiss = useCallback(() => {
        then.current = null;
        setState((prev) => (prev.following ? prev : NONE));
    }, []);
    return { ...state, follow, dismiss };
}
