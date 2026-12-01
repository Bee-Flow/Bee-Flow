import { useEffect, useRef } from 'react';
import { closesOnEscape } from '../closesOnEscape';

/**
 * A question asked in the page before something is done (delete, run, pause): it takes the focus, so it is read out and
 * Tab goes on to its buttons, and Escape is its way out.
 */
export function useAsked(onCancel: () => void) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        // After the menu it was asked from has given the focus back to its button.
        const timer = window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 0);
        return () => window.clearTimeout(timer);
    }, []);
    return { ref, tabIndex: -1, onKeyDown: closesOnEscape(onCancel) };
}
