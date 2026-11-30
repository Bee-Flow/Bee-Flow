import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useWebpageBundleRead } from '@/api/queries/webpagesShell';
import { logger } from '@/utils/logger';
import type { WebpageEditorPageProps, WebpageMode } from '../WebpageEditorPage';

/**
 * The address segment that means "the Webpages tab, ready to describe a new
 * page" (the old Studio launcher sent people to …/webpages/new). Reserved: no
 * webpage has this id, so it is never fetched.
 */
export const NEW_WEBPAGE_ID = 'new';

type Loaded = WebpageEditorPageProps['loaded'];

interface OpenOptions {
    mode?: WebpageMode;
    /** A brief to send to Bee as soon as the page is open (a page just built from it). */
    seedPrompt?: string | null;
}

/**
 * The open page: its loaded bundle, how it opened, and the moves in and out.
 *
 * Loading fetches the whole bundle first and only then swaps the gallery for
 * the page, so the editor always mounts on complete, saved content. Before a
 * different page loads and before the page closes, the OUTGOING page is
 * flushed via `flushRef` (the editor's flushNow).
 *
 * The address is followed: a page id that arrives in it (a link, Back or
 * Forward) opens that page, and an address without one closes it.
 */
export function useOpenWebpage({ initialWebpageId, onWebpageChange, setError, cannotOpen }: {
    initialWebpageId?: string | null;
    onWebpageChange?: (id: string | null) => void;
    setError: (message: string | null) => void;
    /** Said when the server answers without a page (gone, or not shared with this person). */
    cannotOpen: string;
}) {
    const [loadingWebpageId, setLoadingWebpageId] = useState<string | null>(null);
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [opened, setOpened] = useState<OpenOptions>({});
    const flushRef = useRef<(() => Promise<unknown>) | null>(null);
    // The id being fetched, as a ref: a second ask for the same page (StrictMode, a double click) waits for the first.
    const inFlightRef = useRef<string | null>(null);
    // The open page's id, for the handlers that must not wait for a render.
    const openIdRef = useRef<string | null>(null);
    const readBundle = useWebpageBundleRead();

    const loadWebpage = useCallback(async (id: string, options: OpenOptions = {}) => {
        if (inFlightRef.current === id) return;
        inFlightRef.current = id;
        setLoadingWebpageId(id);
        // Never let a flush failure block the load.
        try { await flushRef.current?.(); } catch (err) { logger.debug('best-effort flush', err); }
        try {
            const bundle = await readBundle(id);
            // An answer without a page is not a page: never mount the editor on it.
            if (!bundle?.webpage?.id) throw new Error(cannotOpen);
            setOpened(options);
            setLoaded(bundle);
            openIdRef.current = id;
            onWebpageChange?.(id);
        } catch (err) {
            setError((err as Error).message);
        } finally {
            if (inFlightRef.current === id) inFlightRef.current = null;
            setLoadingWebpageId(null);
        }
    }, [onWebpageChange, readBundle, setError, cannotOpen]);

    /** Back to the gallery. The editor captured its snapshot synchronously; the PUT outlives the unmount. */
    const closeHere = useCallback(() => {
        try {
            const p = flushRef.current?.();
            if (p && typeof p.catch === 'function') p.catch(e => logger.warn('[WebpagesPage] close-flush persist failed', e));
        } catch (e) { logger.warn('[WebpagesPage] close-flush persist failed', e); }
        setLoaded(null);
        openIdRef.current = null;
    }, []);
    const close = useCallback(() => {
        closeHere();
        onWebpageChange?.(null);
    }, [closeHere, onWebpageChange]);

    // Follow the address. Loading by id is deliberate even for a page absent
    // from the (capped) list: the server serves a correctly shared page by id
    // (BFSF-187), and a refusal shows as an error.
    const followAddress = useEffectEvent((id: string | null) => {
        if (id && loaded?.webpage.id !== id) void loadWebpage(id);
        else if (!id && loaded) closeHere();
    });
    useEffect(() => {
        followAddress(initialWebpageId && initialWebpageId !== NEW_WEBPAGE_ID ? initialWebpageId : null);
    }, [initialWebpageId]);

    /** A delete of the open page: back to the gallery, not an editor on a row the server no longer has. */
    const forget = useCallback((id: string) => {
        if (openIdRef.current !== id) return;
        setLoaded(null);
        openIdRef.current = null;
        onWebpageChange?.(null);
    }, [onWebpageChange]);

    return { loaded, opened, loadingWebpageId, loadWebpage, close, forget, flushRef };
}
