/**
 * A part of a Cowork page that is in its address (`/app/cowork?panel=assignments`, `/app/cowork/new?step=review`): going
 * into it adds an entry to the history, so the browser's Back takes it back instead of leaving the page. Leaving it by
 * its own button takes that entry back as well. Nothing is published to the app's router: the page stays the same.
 */
import { useEffect, useEffectEvent } from 'react';

const at = (path: string): boolean => window.location.pathname.endsWith(path);

/** What the address says of the part now; null on another page, or where it says nothing. */
export function partInAddress(path: string, name: string): string | null {
    return at(path) ? new URLSearchParams(window.location.search).get(name) : null;
}

const depthKey = (name: string) => `cowork-${name}`;

/** How many entries deep in this part the history stands. */
function depthOf(name: string): number {
    const depth = (window.history.state as Record<string, unknown> | null)?.[depthKey(name)];
    return typeof depth === 'number' ? depth : 0;
}

/** `onMove`: Back or Forward came to this page, with what the address now says of the part. */
export function useAddressPart(path: string, name: string, onMove: (value: string | null) => void): (value: string | null, depth: number) => void {
    const moved = useEffectEvent(() => { if (at(path)) onMove(partInAddress(path, name)); });
    useEffect(() => {
        const listen = () => moved();
        window.addEventListener('popstate', listen);
        return () => window.removeEventListener('popstate', listen);
    }, []);
    return (value, depth) => {
        if (!at(path) || partInAddress(path, name) === value) return;
        const now = depthOf(name);
        if (depth < now) return window.history.go(depth - now);
        const url = new URL(window.location.href);
        if (value === null) url.searchParams.delete(name); else url.searchParams.set(name, value);
        const to = `${url.pathname}${url.search}${url.hash}`;
        const state = { ...(window.history.state as object | null), [depthKey(name)]: depth };
        if (depth > now) window.history.pushState(state, '', to); else window.history.replaceState(state, '', to);
    };
}
