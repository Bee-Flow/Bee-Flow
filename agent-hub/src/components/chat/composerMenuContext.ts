/**
 * What a picker inside the composer's "+" menu flyout knows about the menu around it: the menu's root (a click there
 * is not "outside" the picker) and how to close the whole menu once something was chosen. Null outside the menu.
 */
import { createContext, useContext, type RefObject } from 'react';

export interface ComposerMenuHandle {
    rootRef: RefObject<HTMLDivElement | null>;
    close: () => void;
}

export const ComposerMenuContext = createContext<ComposerMenuHandle | null>(null);

export const useComposerMenu = (): ComposerMenuHandle | null => useContext(ComposerMenuContext);
