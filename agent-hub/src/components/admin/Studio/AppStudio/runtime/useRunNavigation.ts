import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
    clearScreenRoute, formatScreenHash, parseScreenHash, reachable, routeFromLocation, screenHistoryState, urlWithoutHash,
    type ScreenParams,
} from './screenRoute';

interface ScreenRouteDefinition {
    screens?: { id?: string | null; visibleToRoles?: string[] }[] | null;
}

interface UseScreenRouteOptions {
    /** Off: the hook never reads or writes the URL (today's behaviour). */
    enabled: boolean;
    definition: ScreenRouteDefinition | null | undefined;
    /** Where an empty or refused fragment lands (the public page: its entry screen). */
    homeScreenId: string | null;
    previewRole: string;
    historyScope?: string;
    /** Show a screen without touching history: the host's screen and params setters. */
    show: (screenId: string, params: ScreenParams) => void;
}

/**
 * Mirrors the run view's screen into the address bar (see screenRoute.ts).
 * Returns the half the host's ONE navigation callback calls after it changed
 * the screen: it pushes a history entry. The other half listens for Back and
 * Forward and shows what the entry names, through the same route check a
 * cold link gets: a screen that does not exist here, or that the viewer's
 * role may not see, shows the home screen and the fragment is dropped.
 *
 * The initial screen is the host's to pick (routeFromLocation in its load),
 * so a deep link renders its own screen on the first paint instead of
 * flashing the home screen and fetching its data first.
 */
function useScreenRoute({ enabled, definition, homeScreenId, previewRole, historyScope, show }: UseScreenRouteOptions) {
    const live = useRef({ definition, homeScreenId, previewRole, show });
    useEffect(() => { live.current = { definition, homeScreenId, previewRole, show }; });

    useEffect(() => {
        if (!enabled) return undefined;
        // Entries of another page (an app→app switch, leaving the app) are
        // the shell's to handle; this listener only answers its own path.
        const base = urlWithoutHash();
        const read = () => {
            const now = live.current;
            const route = routeFromLocation(now.definition, now.homeScreenId, now.previewRole, historyScope);
            if (route?.refused) clearScreenRoute();
            else if (historyScope && route && parseScreenHash(window.location.hash)) {
                // A cold link belongs to the viewer who opened it from now on, too.
                const { screenId, params } = route;
                window.history.replaceState(screenHistoryState({ screenId, params }, historyScope), '');
            }
            return route;
        };
        read();
        const onPop = () => {
            if (urlWithoutHash() !== base) return;
            const route = read();
            if (route) live.current.show(route.screenId, route.params);
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [enabled, historyScope]);

    return useCallback((screenId: string, params: ScreenParams) => {
        if (!enabled) return;
        const hash = formatScreenHash(screenId, params);
        const url = `${urlWithoutHash()}${hash}`;
        // The same address again (a nav click on the current screen) is not
        // a step Back should have to undo; its exact params still refresh.
        const write = window.location.hash === hash
            ? (state: Record<string, unknown>) => window.history.replaceState(state, '', url)
            : (state: Record<string, unknown>) => window.history.pushState(state, '', url);
        const route = { screenId, params };
        // A param the browser cannot store (structured clone) only loses its
        // exact form; the entry itself is still written.
        try { write(screenHistoryState(route, historyScope)); }
        catch { write(screenHistoryState(parseScreenHash(hash), historyScope)); }
    }, [enabled, historyScope]);
}

interface UseRunNavigationOptions {
    urlRoute: boolean;
    definition: ScreenRouteDefinition | null | undefined;
    homeScreenId: string | null;
    previewRole: string;
    historyScope?: string;
    /** The host's screen setter. */
    onNavigate: (screenId: string) => void;
    /** The params of the screen the host opened first (from a screen link). */
    initialScreenParams: ScreenParams | null;
}

/**
 * The run view's screen params and its ONE navigation callback, which the
 * shell's nav, navigate actions and navigate effects all call. With
 * `urlRoute` it also writes the screen into the URL and follows Back and
 * Forward; without it, it is exactly the callback the run view always had.
 */
export default function useRunNavigation({
    urlRoute, definition, homeScreenId, previewRole, historyScope, onNavigate, initialScreenParams,
}: UseRunNavigationOptions) {
    const [screenParams, setScreenParams] = useState<ScreenParams>(() => initialScreenParams || {});

    const show = useCallback((screenId: string, params: ScreenParams) => {
        setScreenParams(params);
        onNavigate(screenId);
    }, [onNavigate]);

    const pushRoute = useScreenRoute({ enabled: urlRoute, definition, homeScreenId, previewRole, historyScope, show });
    // An async action can settle after the viewer has left this app.
    const active = useRef(true);
    useLayoutEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    const handleNavigate = useCallback((screenId: string, params?: unknown) => {
        if (!active.current || !reachable(definition, screenId, previewRole)) return false;
        const next: ScreenParams = params && typeof params === 'object' ? params as ScreenParams : {};
        show(screenId, next);
        pushRoute(screenId, next);
        return true;
    }, [definition, previewRole, show, pushRoute]);

    return { screenParams, handleNavigate };
}
