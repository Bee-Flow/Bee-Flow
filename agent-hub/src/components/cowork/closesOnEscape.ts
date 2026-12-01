import type { KeyboardEvent } from 'react';

/**
 * Escape closes just what it is pressed in (an open row, a question in the page), and not what that is part of. As an
 * `onKeyDownCapture` it comes before a listener on the page around it, which leaves a handled Escape alone.
 */
export const closesOnEscape = (close: () => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    close();
};
