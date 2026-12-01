import { flushSync } from 'react-dom';

/** Share Bee's position between the outgoing and incoming Cowork screens. */
export function beeTransition(update: () => void) {
    if (!document.startViewTransition || !globalThis.CSS?.supports('selector(:active-view-transition-type(cowork))')
        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        update();
        return;
    }
    const { ready, finished } = document.startViewTransition({types: ['cowork'], update: () => flushSync(update)});
    // A transition that the next one overtakes is skipped: its update has run, so there is nothing to handle.
    for (const promise of [ready, finished]) void Promise.resolve(promise).catch(() => {});
}
