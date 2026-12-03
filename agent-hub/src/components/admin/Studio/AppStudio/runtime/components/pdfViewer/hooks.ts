import { useEffect, useState, type RefObject } from 'react';
import { pageAtOffset } from './viewerMath';

/** True while the element in `ref` is the document's fullscreen element. */
export function useIsFullscreen(ref: RefObject<HTMLElement | null>): boolean {
    const [on, setOn] = useState(false);
    useEffect(() => {
        const read = () => setOn(!!ref.current && document.fullscreenElement === ref.current);
        document.addEventListener('fullscreenchange', read);
        return () => document.removeEventListener('fullscreenchange', read);
    }, [ref]);
    return on;
}

/** Keeps `onPage` on the page under the top third of `scroller`, following its scroll (one read per frame). */
export function useScrolledPage(scroller: HTMLElement | null, tops: () => number[], onPage: (n: number) => void): void {
    useEffect(() => {
        if (!scroller) return undefined;
        let raf = 0;
        const read = () => { raf = 0; onPage(pageAtOffset(tops(), scroller.scrollTop + scroller.clientHeight / 3)); };
        const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
        scroller.addEventListener('scroll', onScroll, { passive: true });
        return () => { scroller.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
    }, [scroller, tops, onPage]);
}
