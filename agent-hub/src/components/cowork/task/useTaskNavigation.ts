/**
 * Where its owner is in an assignment: the tab of its page, and what Bee has open on Overview. Both are in the address
 * (`/app/cowork/<id>?tab=runs`, `?view=result`), so a reload and a link come back to the same place and Back goes to
 * the place before. What asks for a yes (run, pause, delete) is never in the address: it is asked, not visited.
 */
import { type SetStateAction, useEffect, useId, useState } from 'react';
import { useLocation } from '@/router/history';
import { tabId as uiTabId } from '@/ui/Tabs';
import type { TaskFocus } from '../CoworkNeedFrame';
import { beeTransition } from '../beeTransition';
import type { CoworkSheetPanelProps } from '../coworkSheetPanels';
import type { PeopleRowId } from './CoworkTaskPeople';
import { isOperation, isOrbView, type OrbView } from './CoworkTaskOrb';
import type { TaskTab } from './orbViews';
import type { SettingRowId } from './coworkTaskSettingsModel';

export type AssignmentTab = 'overview' | 'runs' | 'steps' | 'settings';

interface Place { tab: AssignmentTab; view: OrbView }

const TABS: ReadonlySet<string> = new Set<AssignmentTab>(['overview', 'runs', 'steps', 'settings']);
const isTab = (value: string | null): value is AssignmentTab => value !== null && TABS.has(value);
const START: Place = { tab: 'overview', view: 'overview' };

/** The address is this assignment's own. */
const ours = (id: string, pathname: string): boolean => !!id && pathname.endsWith(`/cowork/${encodeURIComponent(id)}`);

/** Where the address says its owner is; null on another address. */
export function placeInAddress(id: string): Place | null {
    if (!ours(id, window.location.pathname)) return null;
    const query = new URLSearchParams(window.location.search);
    const tab = query.get('tab');
    const view = query.get('view');
    return { tab: isTab(tab) ? tab : 'overview', view: view && isOrbView(view) && !isOperation(view) ? view : 'overview' };
}

const inAddress = ({ tab, view }: Place): Place => ({ tab, view: isOperation(view) || view === 'edit' ? 'overview' : view });

/** Put the place in the address; nothing when it is there already. */
function writePlace(id: string, place: Place, replace: boolean): void {
    const now = placeInAddress(id);
    const { tab, view } = inAddress(place);
    if (!now || (now.tab === tab && now.view === view)) return;
    const url = new URL(window.location.href);
    const set = (name: string, value: string) => { if (value === 'overview') url.searchParams.delete(name); else url.searchParams.set(name, value); };
    set('tab', tab);
    set('view', view);
    const to = `${url.pathname}${url.search}${url.hash}`;
    // Not published to the app's router: the page stays the same, only the place in it changes.
    if (replace) window.history.replaceState(window.history.state, '', to);
    else window.history.pushState(window.history.state, '', to);
}

/** Where "open it at …" lands: with Bee what she opens under her, in the advanced view a tab. */
function placeOfFocus(focus: TaskFocus | undefined, withBee: boolean): Place | null {
    switch (focus) {
        case 'review': case 'result': return { tab: 'overview', view: withBee ? focus : 'overview' };
        case 'steps': return withBee ? { tab: 'overview', view: 'steps' } : { tab: 'steps', view: 'overview' };
        case 'uses': case 'when': return withBee ? { tab: 'overview', view: focus } : { tab: 'settings', view: 'overview' };
        default: return null;
    }
}

const focusOf = (panel: CoworkSheetPanelProps['panel']): TaskFocus | undefined => (panel.kind === 'task' ? panel.focus : undefined);
const settingOf = (focus: TaskFocus | undefined): SettingRowId | null => (focus === 'uses' || focus === 'when' ? focus : null);

type Step = Place & { replace: boolean };
const samePlace = (a: Place, b: Place) => a.tab === b.tab && a.view === b.view;

/** The place and the address, kept the same: a step in the page is an entry of the history, and Back takes it back. */
export function usePlace(id: string, first: Place) {
    // Opened at a place (from a card, from the list): the address says so too, without an entry of its own.
    const [place, setPlace] = useState<Step>({ ...first, replace: true });
    const location = useLocation();
    const [seen, setSeen] = useState(location);
    if (location !== seen) {
        setSeen(location);
        const there = placeInAddress(id);
        // Arriving at the address takes the place along; moving within it takes the place it says.
        if (there && ours(id, seen.pathname) && !samePlace(there, inAddress(place))) setPlace({ ...there, replace: true });
    }
    useEffect(() => writePlace(id, place, place.replace), [id, place, location]);
    const go = (step: (was: Place) => Place) => setPlace((was) => {
        const next = step(was);
        return samePlace(next, was) ? was : { ...next, replace: isOperation(next.view) || isOperation(was.view) };
    });
    return { place, go };
}

export function useTaskNavigation(panel: CoworkSheetPanelProps['panel'], withBee: boolean) {
    const id = panel.kind === 'task' ? panel.id : '';
    const [opened, setOpened] = useState(panel);
    const { place, go } = usePlace(id, placeOfFocus(focusOf(panel), withBee) ?? placeInAddress(id) ?? START);
    const [setting, setSetting] = useState<SettingRowId | null>(settingOf(focusOf(panel)));
    const [people, setPeople] = useState<PeopleRowId | null>(null);
    const [accessTurn, setAccessTurn] = useState({message: '', n: 0});
    const tabId = useId();
    const { tab, view } = place;
    const setTab = (next: AssignmentTab) => go((was) => ({ ...was, tab: next }));
    const setView = (next: SetStateAction<OrbView>) => {
        beeTransition(() => go((was) => ({ tab: 'overview', view: typeof next === 'function' ? next(was.view) : next })));
    };
    // Opened by something on the page (a link, a card, the conversation): the focus follows to the tab.
    const openTab = (next: AssignmentTab) => {
        setTab(next);
        queueMicrotask(() => document.getElementById(uiTabId(tabId, next))?.focus());
    };
    /** Open a part of the assignment under Bee: a setting by its row, the steps in her workspace, the rest by name. */
    const openView = (next: TaskTab, row: SettingRowId = 'what') => setView(next === 'settings' ? row : next === 'steps' ? 'overview' : next);
    /** Open a setting: under Bee, or as its row on the Settings tab. */
    const openSetting = (row: SettingRowId) => {
        setSetting(row);
        if (withBee) setView(row); else openTab('settings');
    };
    /** Something asks to open this same assignment at a part of it (its own cards, a card opened elsewhere). */
    const show = (focus: TaskFocus | undefined) => {
        const row = settingOf(focus);
        if (row) return openSetting(row);
        const next = placeOfFocus(focus ?? 'review', withBee) ?? START;
        if (withBee) beeTransition(() => go(() => next)); else openTab(next.tab);
    };
    if (panel !== opened) {
        setOpened(panel);
        const next = focusOf(panel) ? placeOfFocus(focusOf(panel), withBee) : null;
        if (next) { go(() => next); setSetting(settingOf(focusOf(panel))); }
    }
    /** Bee was asked about who can open the assignment: the row it is about, with the request in it. */
    const askAccess = (row: PeopleRowId, message: string) => {
        setAccessTurn(turn => ({message, n: turn.n + 1}));
        setPeople(row);
    };
    return { tabId, tab, setTab, openTab, view, setView, openView, openSetting, show, setting, setSetting, people, setPeople, accessTurn, askAccess };
}

export type Nav = ReturnType<typeof useTaskNavigation>;

/** Where a change that is ready is shown with its Approve: the Overview (with Bee: her workspace), and the Steps tab. */
export function showsChange(nav: Nav, underBee: boolean): boolean {
    if (nav.tab === 'steps') return true;
    return nav.tab === 'overview' && (!underBee || nav.view === 'overview' || nav.view === 'edit' || nav.view === 'review');
}
