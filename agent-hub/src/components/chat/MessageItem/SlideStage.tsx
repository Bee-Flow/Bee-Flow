import { useLayoutEffect, useRef } from 'react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, VIEWER_WIDTH } from './deckSlides';

/**
 * One slide of a deck's viewer page, filling the box it is in (a 16:9 box).
 *
 * The page goes in by srcDoc into a frame with `sandbox="allow-scripts"` and no same-origin: an opaque origin,
 * so the viewer's own fit script runs but nothing in the frame can reach the app, its storage or its session (the
 * library cards and the Documents viewer show the same page the same way). The frame holds every slide at full
 * size, one under the other; it is scaled to the box and shifted up by whole slides, so stepping is a transform
 * and never reloads or scrolls anything. The frame is a picture: no focus, no clicks.
 */
export default function SlideStage({ html, count, index, title }: { html: string; count: number; index: number; title: string }) {
    const boxRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    useLayoutEffect(() => {
        const box = boxRef.current;
        const frame = frameRef.current;
        if (!box || !frame) return undefined;
        const fit = () => {
            const scale = box.clientWidth / SLIDE_WIDTH || 0;
            frame.style.width = `${VIEWER_WIDTH}px`;
            frame.style.height = `${Math.ceil(count * SLIDE_HEIGHT)}px`;
            frame.style.transform = `translateY(${-index * SLIDE_HEIGHT * scale}px) scale(${scale})`;
        };
        fit();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(fit);
        observer.observe(box);
        return () => observer.disconnect();
    }, [count, index]);
    return (
        <div ref={boxRef} className="absolute inset-0 overflow-hidden" data-testid="deck-stage" data-slide-index={index}>
            <iframe ref={frameRef} title={title} srcDoc={html} sandbox="allow-scripts" referrerPolicy="no-referrer"
                tabIndex={-1} aria-hidden="true"
                className="pointer-events-none absolute left-0 top-0 origin-top-left border-0 transition-transform duration-300 ease-out motion-reduce:transition-none" />
        </div>
    );
}
