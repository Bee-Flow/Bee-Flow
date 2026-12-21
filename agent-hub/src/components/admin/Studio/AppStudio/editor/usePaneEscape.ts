import { useEffect, useEffectEvent, useRef } from 'react';

/** Listen after child controls and ignore menus rendered outside the pane.
 * Only a focused pane can consume Escape, before the window clears the selection. */
export function usePaneEscape<T extends HTMLElement>(enabled: boolean, close: () => void) {
    const ref = useRef<T>(null);
    const dismiss = useEffectEvent(close);
    useEffect(() => {
        const doc = ref.current?.ownerDocument;
        if (!enabled || !doc) return;
        const keyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
            if (!ref.current?.contains(event.target as Node)) return;
            event.stopPropagation();
            dismiss();
        };
        doc.addEventListener('keydown', keyDown);
        return () => doc.removeEventListener('keydown', keyDown);
    }, [enabled]);
    return ref;
}
