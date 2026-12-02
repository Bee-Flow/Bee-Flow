import { flushSync } from 'react-dom';

/** A transition that another one took over from, or that the browser skipped, changed the page all the same. */
const skipped = () => undefined;

/** Share Bee's position between the outgoing and incoming Cowork screens. */
export function beeTransition(update: () => void) {
    if (!document.startViewTransition || !globalThis.CSS?.supports('selector(:active-view-transition-type(cowork))')
        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        update();
        return;
    }
    const transition = document.startViewTransition({types: ['cowork'], update: () => flushSync(update)});
    transition.ready?.catch(skipped);
    transition.finished?.catch(skipped);
}
