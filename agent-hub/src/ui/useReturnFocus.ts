import { useEffect, useRef } from 'react';

/**
 * Give the focus back to what had it when a popup opened, once the popup
 * closes. For the popups that are not a Modal (the dialog stack in
 * components/shared/Modal does this itself): a hand-drawn overlay or a
 * disclosure menu. Without it, closing one with Escape while the focus is
 * inside drops the focus on <body>, and a keyboard user starts again at the
 * top of the page.
 *
 * The focus only moves back when it is lost (on <body>, or on an element that
 * is gone): a click that put it somewhere else on purpose keeps it there.
 */
export function useReturnFocus(open: boolean): void {
    const opener = useRef<HTMLElement | null>(null);
    useEffect(() => {
        if (!open) return undefined;
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        return () => {
            const target = opener.current;
            opener.current = null;
            // After the popup's own unmount: wait until the browser has settled where the focus went.
            window.setTimeout(() => {
                const now = document.activeElement;
                const lost = !now || now === document.body || !now.isConnected;
                if (lost && target?.isConnected) target.focus();
            }, 0);
        };
    }, [open]);
}
