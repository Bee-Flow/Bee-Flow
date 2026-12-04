import { useEffect, useState, type RefObject } from 'react';

/** How far around the view a page counts as near: it is drawn before it scrolls in. */
const NEAR_MARGIN = '800px 0px';
/** A page box resized this recently is shown scaled; it is drawn again at the new width once it rests. */
const RESIZE_SETTLE_MS = 150;

/**
 * Whether a page box is near the view (within NEAR_MARGIN: its canvas exists and it is drawn) and whether it is
 * in the view itself (it renders first, and gets its text layer). Without IntersectionObserver (very old
 * engines, tests) every page is both.
 */
export function usePageVisibility(boxRef: RefObject<HTMLElement | null>, root: HTMLElement | null): { near: boolean; inView: boolean } {
    const always = typeof IntersectionObserver === 'undefined';
    const [near, setNear] = useState(always);
    const [inView, setInView] = useState(always);
    useEffect(() => {
        const box = boxRef.current;
        if (!box || typeof IntersectionObserver === 'undefined') return undefined;
        const watch = (rootMargin: string, set: (on: boolean) => void) => {
            const io = new IntersectionObserver((entries) => {
                const last = entries[entries.length - 1];
                if (last) set(last.isIntersecting);
            }, { root, rootMargin });
            io.observe(box);
            return io;
        };
        const observers = [watch(NEAR_MARGIN, setNear), watch('0px', setInView)];
        return () => { for (const io of observers) io.disconnect(); };
    }, [boxRef, root]);
    // A page in the view is near it too, whichever observer spoke first.
    return { near: near || inView, inView };
}

/**
 * The width a page is drawn at: the first width at once, a change only once it has rested. A panel dragged
 * wider changes the width on every frame; drawing every page again for each of them is what makes it stutter,
 * and in the meantime the page box (and its canvas) already has the new size, showing the old drawing scaled.
 */
export function useSettledWidth(width: number): number {
    const [settled, setSettled] = useState(width);
    useEffect(() => {
        if (width === settled) return undefined;
        const timer = setTimeout(() => setSettled(width), RESIZE_SETTLE_MS);
        return () => clearTimeout(timer);
    }, [width, settled]);
    return settled < 1 ? width : settled;
}
