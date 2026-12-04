// The file open on the right is in the address (`?open=<id>`), as an opened file is in any web app: a link to it opens
// it, Back closes it (and does not leave the page, a project's Library included), Forward opens it again. Opening one
// adds a step to the history; opening another while one is open replaces that step; closing it takes the file out of
// the address in that same step.
import { useEffect, useRef } from 'react';
import type { FileViewer } from './useFileViewer';

const PARAM = 'open';

const openInAddress = (): string | null => new URLSearchParams(window.location.search).get(PARAM);

function addressWith(id: string | null): string {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set(PARAM, id);
    else url.searchParams.delete(PARAM);
    return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Keep the address and the open file together. `openById` opens an item of the list on screen by its id and says
 * whether it found it (a link may name a file the list has not loaded yet: it is tried again as the list grows).
 */
export function useViewerAddress(viewer: FileViewer, openById: (id: string) => boolean): void {
    const openId = viewer.viewed?.item.id ?? null;
    const shown = useRef<string | null>(null);
    const { close } = viewer.side;
    // The open file into the address.
    useEffect(() => {
        const was = shown.current;
        shown.current = openId;
        if (was === openId) return;
        const inAddress = openInAddress();
        if (openId && inAddress !== openId) {
            const state = window.history.state as Record<string, unknown> | null;
            if (was && inAddress) window.history.replaceState(state, '', addressWith(openId));
            else window.history.pushState(state, '', addressWith(openId));
        } else if (!openId && inAddress) {
            window.history.replaceState(window.history.state, '', addressWith(null));
        }
    }, [openId]);
    // A link to a file: open it once the list has it, while the address still names it (the list remounts when a file
    // opens beside it; a file closed since is out of the address and stays closed).
    const linked = useRef(openInAddress());
    // Back and Forward: the address into the open file. A file the list does not show (not loaded yet, or gone) closes
    // the open one and is opened as a link is, once the list has it; the address keeps naming it.
    useEffect(() => {
        const onPop = () => {
            const wanted = openInAddress();
            shown.current = wanted;
            if (!wanted) close();
            else if (wanted !== openId && !openById(wanted)) {
                shown.current = null;
                linked.current = wanted;
                close();
            }
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [openId, openById, close]);
    useEffect(() => {
        const id = linked.current;
        if (!id || openId) return;
        if (openInAddress() !== id) { linked.current = null; return; }
        if (openById(id)) { linked.current = null; shown.current = id; }
    });
}
