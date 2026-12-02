import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FileSelection } from '../components/chat/sideFile/fileSelection';
import { OPEN_FILE_SIDE_EVENT, type OpenFileDetail } from '../components/chat/sideFile/sideFileEvents';

/** The file beside the chat: its name, and the version on screen (null: the latest, following new ones). */
export interface SideFileTarget {
    name: string;
    version: number | null;
    /** The version whose arrival in the chat opened the panel: its changed objects are outlined once. */
    arrived?: number;
}

/** The file panel's state as the hub passes it around: one object, so it travels as one prop. */
export interface SideFileState {
    file: SideFileTarget | null;
    selection: FileSelection | null;
    open: (detail: OpenFileDetail) => void;
    close: () => void;
    /** Close the panel but keep what is selected (the phone viewer's "Ask for a change"). */
    dismiss: () => void;
    /** Step to a version (null: the latest). Selecting is for the latest only, so it clears. */
    showVersion: (version: number | null) => void;
    setSelection: (selection: FileSelection | null) => void;
    /** Take these refs out of the selection (a chip's ×). */
    removeRefs: (refs: string[]) => void;
    clearSelection: () => void;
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

    const open = useCallback((detail: OpenFileDetail) => {
        if (!detail?.name) return;
        setFile((prev) => {
            if (!prev || prev.name.toLowerCase() !== detail.name.toLowerCase()) setSelection(null);
            return {
                name: detail.name, version: typeof detail.version === 'number' ? detail.version : null,
                ...(typeof detail.arrived === 'number' ? { arrived: detail.arrived } : {}),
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

    useEffect(() => {
        const onOpen = (e: CustomEvent<OpenFileDetail | null>) => {
            if (!e?.detail?.name) return;
            e.preventDefault();
            open(e.detail);
        };
        window.addEventListener(OPEN_FILE_SIDE_EVENT, onOpen as EventListener);
        return () => window.removeEventListener(OPEN_FILE_SIDE_EVENT, onOpen as EventListener);
    }, [open]);

    return useMemo(() => ({ file, selection, open, close, dismiss, showVersion, setSelection, removeRefs, clearSelection }),
        [file, selection, open, close, dismiss, showVersion, removeRefs, clearSelection]);
}
