import { useSyncExternalStore } from 'react';

/**
 * The in-house router: the browser history as a store.
 *
 * The page a person sees is derived from the address (authedApp/appRoutes.ts
 * holds the table); this module only moves the address and tells React when
 * it moved. Every in-app navigation goes through navigate(); Back and Forward
 * arrive through popstate. A pushState made elsewhere (a page rewriting its
 * own query string, a chat shortening its URL) is not published until the next
 * navigate() or popstate: the shell derives its page from the moves it is told
 * about, so a page that touches the address bar for its own bookkeeping cannot
 * swap the page underneath itself.
 *
 * The History API has no params, patterns or back/forward hooks of its own,
 * which is all this app needs, so there is no library behind this file.
 */
export interface RouteLocation {
    pathname: string;
    search: string;
    hash: string;
    /** The history.state the entry was written with. */
    state: unknown;
}

export interface NavigateOptions {
    /** Rewrite the current entry instead of adding one. */
    replace?: boolean;
    /** Stored as history.state; pages read it back on popstate. */
    state?: unknown;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let current: RouteLocation | null = null;

function readLocation(): RouteLocation {
    const { pathname, search, hash } = window.location;
    return { pathname, search, hash, state: window.history.state };
}

function sameLocation(a: RouteLocation, b: RouteLocation): boolean {
    return a.pathname === b.pathname && a.search === b.search && a.hash === b.hash && a.state === b.state;
}

/**
 * The address as last published. With nobody listening yet it is whatever the
 * browser says, but the same object while the address is unchanged: React
 * reads the snapshot twice before it subscribes and warns (an infinite-loop
 * guard) when the two reads are different objects.
 */
export function getLocation(): RouteLocation {
    if (current === null) current = readLocation();
    else if (listeners.size === 0) {
        const now = readLocation();
        if (!sameLocation(now, current)) current = now;
    }
    return current;
}

function publish(): void {
    current = readLocation();
    for (const listener of listeners) listener();
}

// A browser can deliver popstate to window listeners in registration
// order. Check an active editor before publishing, while it is still mounted.
type TraversalGuard = (event: PopStateEvent) => boolean;
let traversal: TraversalGuard | null = null;
export function registerTraversalGuard(guard: TraversalGuard) {
    traversal = guard;
    return () => { if (traversal === guard) traversal = null; };
}

function onPopState(event: PopStateEvent): void {
    if (!traversal || traversal(event)) publish();
}

export function subscribeLocation(listener: Listener): () => void {
    if (listeners.size === 0) {
        window.addEventListener('popstate', onPopState);
        // Keep the render snapshot when the browser hasn't moved. A new
        // object here would replay the initial link as a navigation.
        getLocation();
    }
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('popstate', onPopState);
    };
}

/** pathname + search of an address, so a hash difference alone is not a new entry. */
function withoutHash(href: string): string {
    const url = new URL(href, window.location.origin);
    return url.pathname + url.search;
}

/**
 * Move to `to` (a path with optional query and hash). The same address is not
 * written twice in a row, so a page that asks for where it already is does not
 * grow the history; the move is still published, so state derived from the
 * address is rebuilt.
 */
export function navigate(to: string, { replace = false, state = null }: NavigateOptions = {}): void {
    const same = withoutHash(to) === window.location.pathname + window.location.search;
    if (replace) window.history.replaceState(state, '', to);
    else if (!same) window.history.pushState(state, '', to);
    publish();
}

/** Publish the address again without moving: what it means has changed (a route table grew). */
export function refreshLocation(): void {
    publish();
}

/** The current address, re-rendering on every navigate() and on popstate. */
export function useLocation(): RouteLocation {
    return useSyncExternalStore(subscribeLocation, getLocation, getLocation);
}
