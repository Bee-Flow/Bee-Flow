import { useLayoutEffect, type RefObject } from 'react';

/**
 * "Ask Bee" stays at the bottom of the page while a long part scrolls; what has to stay in sight above it (the buttons
 * of a decision) is stuck to its top. How high that is, is written on the page as --cowork-dock.
 */
export default function useDockHeight(root: RefObject<HTMLElement | null>): void {
    useLayoutEffect(() => {
        const page = root.current;
        const dock = page?.querySelector<HTMLElement>(':scope > .cowork-conversation');
        if (!page || !dock || typeof ResizeObserver === 'undefined') return;
        const measure = () => page.style.setProperty('--cowork-dock', `${dock.offsetHeight}px`);
        measure();
        const watch = new ResizeObserver(measure);
        watch.observe(dock);
        return () => watch.disconnect();
    }, [root]);
}
