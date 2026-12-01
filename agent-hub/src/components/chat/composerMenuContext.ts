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

/**
 * For a picker that also opens elsewhere: inside the menu the menu's root counts as its anchor (a click there is
 * not outside), and choosing something closes the menu; elsewhere its own anchor, and nothing more to close.
 */
export function useMenuAnchor<T extends HTMLElement>(own: RefObject<T | null> | undefined): { anchor: RefObject<HTMLElement | null> | undefined; closeMenu: () => void } {
    const menu = useComposerMenu();
    return { anchor: menu ? menu.rootRef : own, closeMenu: menu ? menu.close : () => undefined };
}
