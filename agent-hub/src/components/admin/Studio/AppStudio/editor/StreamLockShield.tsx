import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * The width of the surface's vertical scrollbar, written onto the shield as
 * `--ase-scrollbar-gutter` while the lock is on: the shield leaves that strip
 * uncovered, so the scrollbar can still be dragged during a build (a drag on it
 * lands on the surface, which yields the camera just like a wheel does).
 */
function useScrollbarGutter(surfaceRef: RefObject<HTMLDivElement | null>, shieldRef: RefObject<HTMLDivElement | null>, active: boolean) {
    useLayoutEffect(() => {
        const surface = surfaceRef.current;
        const shield = shieldRef.current;
        if (!active || !surface || !shield) return undefined;
        const measure = () => {
            shield.style.setProperty('--ase-scrollbar-gutter', `${Math.max(0, surface.offsetWidth - surface.clientWidth)}px`);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(surface);
        return () => observer.disconnect();
    }, [surfaceRef, shieldRef, active]);
}

/**
 * The stream-lock shield: while the AI edits it blocks pointer events on the canvas, and
 * nothing more. A wheel on it scrolls the surface (and, through useBuildFollow, yields the camera).
 */
export default function StreamLockShield({ streamLock, surfaceRef }: { streamLock: boolean; surfaceRef: RefObject<HTMLDivElement | null>; }) {
    const shieldRef = useRef<HTMLDivElement>(null);
    useScrollbarGutter(surfaceRef, shieldRef, streamLock);
    return <div
        ref={shieldRef}
        aria-hidden={!streamLock}
        data-stream-lock={streamLock || undefined}
        className={`absolute inset-y-0 left-0 right-[var(--ase-scrollbar-gutter,0px)] z-30 ${streamLock ? '' : 'pointer-events-none'}`}
        onWheel={streamLock ? (e) => {
            const el = surfaceRef.current;
            if (!el) return;
            el.scrollBy({ top: e.deltaY });
            // The gesture reached the shield, not the surface — tell the
            // surface anyway, so the camera yields to the person.
            el.dispatchEvent(new Event('wheel'));
        } : undefined}
        onPointerDown={streamLock ? () => { surfaceRef.current?.dispatchEvent?.(new Event('pointerdown')); } : undefined} />;
}
