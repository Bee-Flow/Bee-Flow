/**
 * The Apps side of the sidebar (Tom, 2026-11-29): the Chat · Apps · Studio switch opens it. Instead of the places and
 * the chat list it shows the sections of Apps (Applications, Forms, Webpages, Meetings); the page shows what is in
 * them. Meetings moved here from the places.
 */
import { AppWindow, ClipboardList, Globe, Mic } from 'lucide-react';
import type { NavRowItem } from './sidebarNav';
import { TOOLBOX_PAGES } from './sidebarNav';

type Translate = (key: string, fallback?: string) => string;
type Navigate = ((path: string) => void) | null | undefined;

/** The pages whose sidebar is the Apps side: the Apps tabs, a running app or form, a webpage, the meetings. */
export const APPS_PAGES: ReadonlySet<string> = new Set([...TOOLBOX_PAGES, 'meetings']);

export const isAppsPage = (page: string | undefined): boolean => !!page && APPS_PAGES.has(page);

export interface AppsSectionsOptions {
    t: Translate;
    onNavigate: Navigate;
    currentPage?: string;
    apps: boolean;
    forms: boolean;
    webpages: boolean;
    meetings: boolean;
}

const SECTION_PAGES: Record<string, readonly string[]> = {
    apps: ['apps', 'appRun', 'toolbox'],
    forms: ['forms', 'formView'],
    webpages: ['webpages'],
    meetings: ['meetings'],
};

/** The section rows, in this order, each only for someone who has it; empty for someone with nothing in Apps. */
export function buildAppsSections(o: AppsSectionsOptions): NavRowItem[] {
    // Meetings keeps its key (nav-meetings: the tour's anchor and its tests); the others are the Apps tabs.
    const row = (key: 'apps' | 'forms' | 'webpages' | 'meetings', label: string, icon: NavRowItem['icon']): NavRowItem => ({
        key: key === 'meetings' ? 'meetings' : `toolbox-${key}`, label, icon,
        onClick: () => o.onNavigate?.(key),
        active: !!o.currentPage && SECTION_PAGES[key].includes(o.currentPage),
    });
    return [
        ...(o.apps ? [row('apps', o.t('toolbox.tab.apps', 'Applications'), AppWindow)] : []),
        ...(o.forms ? [row('forms', o.t('toolbox.tab.forms', 'Forms'), ClipboardList)] : []),
        ...(o.webpages ? [row('webpages', o.t('toolbox.tab.webpages', 'Webpages'), Globe)] : []),
        ...(o.meetings ? [row('meetings', o.t('shell.places.meetings', 'Meetings'), Mic)] : []),
    ];
}
