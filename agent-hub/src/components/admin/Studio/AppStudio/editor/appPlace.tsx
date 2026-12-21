/**
 * Where in an open app the person is: the view that replaces the canvas (Data, Logic, Roles, Tests) and,
 * in Data, its subtab. The Studio's own path carries it, studio/apps/<id>[/<view>[/<subtab>]], so a
 * reload, a bookmark or a pasted link lands where the person was. The section (AppStudio/index) provides
 * the context and writes the address; the editor's header reports the view and the Data view its subtab.
 */
import { createContext, useCallback, useContext, useMemo, useRef, type RefObject } from 'react';
import { PANEL_VIEWS, type HeaderView, type PanelView } from './header/headerModel';

/** The Data view's subtabs, as DataView names them. */
const DATA_TABS = Object.freeze(['tables', 'sources', 'transform', 'measures', 'analysis', 'models', 'map', 'variables', 'business-rules'] as const);
const DEFAULT_DATA_TAB = 'tables';

export interface AppPlace { view: HeaderView; tab: string | null }

export interface AppPlaceValue {
    /** The Data subtab the address named when the app was opened, or null. */
    initialDataTab: string | null;
    reportView: (view: HeaderView) => void;
    reportDataTab: (tab: string) => void;
}

const NOWHERE: AppPlaceValue = { initialDataTab: null, reportView: () => {}, reportDataTab: () => {} };

export const AppPlaceContext = createContext<AppPlaceValue>(NOWHERE);

export const useAppPlace = (): AppPlaceValue => useContext(AppPlaceContext);

const isPanelView = (v: unknown): v is PanelView => (PANEL_VIEWS as readonly unknown[]).includes(v);
const isDataTab = (v: unknown): v is string => (DATA_TABS as readonly unknown[]).includes(v);

/** The Studio path of an app at a place: the canvas (edit or preview) is the app's own address. */
export function appPlacePath(appId: string, place: AppPlace): string {
    const base = `studio/apps/${encodeURIComponent(appId)}`;
    if (!isPanelView(place.view)) return base;
    if (place.view === 'data' && place.tab && place.tab !== DEFAULT_DATA_TAB && isDataTab(place.tab)) return `${base}/data/${place.tab}`;
    return `${base}/${place.view}`;
}

/** The view and Data subtab the path's third and fourth segments name; 'builders' (a notice's link) is the Roles view. */
export function placeFromRoute(sub: string | null | undefined, subId: string | null | undefined): { view: PanelView | null; tab: string | null } {
    const view = sub === 'builders' ? 'roles' : isPanelView(sub) ? sub : null;
    return { view, tab: view === 'data' && isDataTab(subId) ? subId : null };
}

type Navigate = ((path: string, options?: { replace?: boolean }) => void) | undefined;

/**
 * The section's part: where the open app is, and the address that says it. `begin` starts an opened
 * app at a place and answers its path; a later move replaces the address (a click is no history entry).
 */
export function useAppAddress(navigate: RefObject<Navigate>, initialDataTab: string | null) {
    const place = useRef<{ appId: string | null; at: AppPlace; path: string | null }>({ appId: null, at: { view: 'edit', tab: null }, path: null });
    const go = useCallback((change: Partial<AppPlace>) => {
        const cur = place.current;
        if (!cur.appId) return;
        cur.at = { ...cur.at, ...change };
        const path = appPlacePath(cur.appId, cur.at);
        if (path === cur.path) return;
        cur.path = path;
        navigate.current?.(path, { replace: true });
    }, [navigate]);
    const begin = useCallback((appId: string, at: AppPlace): string => {
        const path = appPlacePath(appId, at);
        place.current = { appId, at, path };
        return path;
    }, []);
    const forget = useCallback(() => { place.current = { appId: null, at: { view: 'edit', tab: null }, path: null }; }, []);
    const value = useMemo<AppPlaceValue>(() => ({
        initialDataTab,
        reportView: (view: HeaderView) => go({ view }),
        reportDataTab: (tab: string) => go({ tab }),
    }), [initialDataTab, go]);
    return { value, begin, forget };
}
