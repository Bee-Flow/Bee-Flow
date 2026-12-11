import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileSelection } from '../components/chat/sideFile/fileSelection';
import { OPEN_FILE_SIDE_EVENT, type OpenFileDetail, type ResearchTarget, type WebSourcesTarget } from '../components/chat/sideFile/sideFileEvents';

/** The file beside the chat: its name, and the version on screen (null: the latest, following new ones). */
export interface SideFileTarget {
    name: string;
    version: number | null;
    /** The version whose arrival in the chat opened the panel: its changed objects are outlined once. */
    arrived?: number;
    /** A file still in the composer: its own bytes (no versions yet). */
    local?: Blob;
    /** A new, empty file ("New" → Word in Documents): the composer asks what it should become. */
    fresh?: { documentId: string };
    /** A picture of the chat: where it is read from. */
    picture?: string;
    /** The web sources of an answer in place of a file (and behind a photo opened from them). */
    webSources?: WebSourcesTarget;
    /** An Investigate run's activity in place of a file. */
    research?: ResearchTarget;
}

/** The file panel's state as the hub passes it around: one object, so it travels as one prop. */
export interface SideFileState {
    file: SideFileTarget | null;
    selection: FileSelection | null;
    open: (detail: OpenFileDetail) => void;
    close: () => void;
    /** Close the panel but keep what is selected (the phone viewer's "Ask about this"). */
    dismiss: () => void;
    /** Step to a version (null: the latest). Selecting is for the latest only, so it clears. */
    showVersion: (version: number | null) => void;
    setSelection: (selection: FileSelection | null) => void;
    /** Take these refs out of the selection (a chip's ×). */
    removeRefs: (refs: string[]) => void;
    clearSelection: () => void;
    /** True once after a person opened the panel (not when a new version opened it): the focus moves into it. */
    claimFocus: () => boolean;
    /**
     * A message went with these attachments. A file shown from the composer turns into its sent copy (its latest
     * version); when it was taken out of the composer first, nothing in the chat holds it, so the panel closes.
     */
    sent: (names: readonly string[]) => void;
    /** What had the focus when a person opened the panel, for the focus to go back to when it closes. */
    opener: () => HTMLElement | null;
}

/** The focused element outside the file panel, or null. */
function focusedOutsidePanel(): HTMLElement | null {
    if (typeof document === 'undefined') return null;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return null;
    return active.closest('[data-testid="side-file-panel"]') ? null : active;
}

/**
 * The file panel beside the chat (components/chat/sideFile/SideFilePanel): which file, which version,
 * what is selected in it. `closeOthers` runs when it opens: it shares the side slot with the notebook,
 * the Gamma preview, the webpage and the document panels. A card's or a chip's Open arrives as the
 * `beeflow:open-file-side` event (sideFileEvents.ts) and is claimed here at every width: on a phone
 * the panel opens as a full-screen viewer.
 */
export default function useSideFileState(closeOthers: () => void): SideFileState {
    const [file, setFile] = useState<SideFileTarget | null>(null);
    const [selection, setSelection] = useState<FileSelection | null>(null);
    const focusWanted = useRef(false);
    const openerRef = useRef<HTMLElement | null>(null);

    const open = useCallback((detail: OpenFileDetail) => {
        if (!detail?.name) return;
        if (typeof detail.arrived !== 'number' && !detail.quiet) {
            focusWanted.current = true;
            openerRef.current = focusedOutsidePanel();
        }
        setFile((prev) => {
            if (!prev || prev.name.toLowerCase() !== detail.name.toLowerCase()) setSelection(null);
            return {
                name: detail.name, version: typeof detail.version === 'number' ? detail.version : null,
                ...(typeof detail.arrived === 'number' ? { arrived: detail.arrived } : {}),
                ...(detail.local ? { local: detail.local } : {}),
                ...(detail.fresh ? { fresh: detail.fresh } : {}),
                ...(detail.picture ? { picture: detail.picture } : {}),
                ...(detail.webSources ? { webSources: detail.webSources } : {}),
                ...(detail.research ? { research: detail.research } : {}),
            };
        });
        closeOthers();
    }, [closeOthers]);

    const close = useCallback(() => { setFile(null); setSelection(null); }, []);
    const dismiss = useCallback(() => setFile(null), []);
    const showVersion = useCallback((version: number | null) => {
        setFile((prev) => (prev ? { ...prev, version } : prev));
        setSelection(null);
    }, []);
    const removeRefs = useCallback((refs: string[]) => {
        setSelection((prev) => {
            if (!prev) return prev;
            const items = prev.items.filter((i) => !refs.includes(i.ref));
            return items.length ? { ...prev, items } : null;
        });
    }, []);
    const clearSelection = useCallback(() => setSelection(null), []);
    const claimFocus = useCallback(() => {
        const wanted = focusWanted.current;
        focusWanted.current = false;
        return wanted;
    }, []);
    const opener = useCallback(() => openerRef.current, []);
    const sent = useCallback((names: readonly string[]) => {
        setFile((prev) => {
            if (!prev?.local) return prev;
            const name = prev.name.toLowerCase();
            if (names.some((n) => n.toLowerCase() === name)) return { name: prev.name, version: null };
            setSelection(null);
            return null;
        });
    }, []);

    useEffect(() => {
        const onOpen = (e: CustomEvent<OpenFileDetail | null>) => {
            if (!e?.detail?.name) return;
            e.preventDefault();
            open(e.detail);
        };
        window.addEventListener(OPEN_FILE_SIDE_EVENT, onOpen as EventListener);
        return () => window.removeEventListener(OPEN_FILE_SIDE_EVENT, onOpen as EventListener);
    }, [open]);

    return useMemo(() => ({ file, selection, open, close, dismiss, showVersion, setSelection, removeRefs, clearSelection, claimFocus, opener, sent }),
        [file, selection, open, close, dismiss, showVersion, removeRefs, clearSelection, claimFocus, opener, sent]);
}
