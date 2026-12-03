// How the panel beside the chat is laid out right now, for what it draws: beside the chat, or as a layer over it
// (when beside it would leave the chat too narrow to read). ResizableSidePanel decides and provides it.
import { createContext, useContext } from 'react';

export interface PanelLayout {
    /** The panel lies over the chat (full width, above the composer) instead of beside it. */
    layer: boolean;
    /** A layer with no message box below it (the chat home, whose box is in the middle of the chat): it covers the box. */
    coversComposer?: boolean;
}

export const PanelLayoutContext = createContext<PanelLayout>({ layer: false });

export const usePanelLayout = (): PanelLayout => useContext(PanelLayoutContext);
