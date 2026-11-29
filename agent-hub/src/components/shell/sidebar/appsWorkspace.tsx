/**
 * The Apps side of the sidebar (Tom, 2026-11-29): the Chat · Apps · Studio switch opens it. Instead of the places and
 * the chat list it shows the sections of Apps (Applications, Forms, Webpages, Meetings) and, below them, the items
 * themselves under a heading each. Meetings moved here from the places.
 */
import { AppWindow, ClipboardList, Globe, Mic } from 'lucide-react';
import type { FlyoutGroup, NavItem, NavRowItem } from './sidebarNav';
import { TOOLBOX_PAGES } from './sidebarNav';
import { ACCENT_BAR, ROW, ROW_ACTIVE, ROW_IDLE, SECTION_LBL } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;
type Navigate = ((path: string) => void) | null | undefined;

/** The pages whose sidebar is the Apps side: the Apps tabs, a running app or form, a webpage, the meetings. */
export const APPS_PAGES: ReadonlySet<string> = new Set([...TOOLBOX_PAGES, 'meetings']);

export const isAppsPage = (page: string | undefined): boolean => !!page && APPS_PAGES.has(page);

/** How many items of each kind the Apps side lists before "Show all". */
export const APPS_LIST_LIMIT = 12;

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

/** One item of a kind: its icon and its name, lit while it is open. */
function ItemRow({ item }: { item: NavItem }) {
    const Icon = item.icon;
    return (
        <button
            type="button"
            onClick={item.onClick ?? undefined}
            aria-current={item.active ? 'page' : undefined}
            className={`group ${ROW} ${item.active ? ROW_ACTIVE : ROW_IDLE}`}
            data-testid={`nav-${item.key}`}
        >
            {item.active && <div aria-hidden="true" className={ACCENT_BAR} />}
            {item.iconNode || (Icon ? <Icon className="w-4 h-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} /> : null)}
            <span className={`min-w-0 flex-1 truncate text-[length:var(--ui-text-sm)] ${item.active ? 'font-semibold text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] group-hover:text-[var(--ui-text)]'}`}>{item.label}</span>
            {item.desc && <span className="shrink-0 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{item.desc}</span>}
        </button>
    );
}

/** The items of Apps under a heading per kind, with "Show all" beside it; scrolls in the height that is left. */
export function AppsItemList({ groups }: { groups: readonly FlyoutGroup[] }) {
    return (
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-2 py-2" data-testid="sidebar-apps-items">
            {groups.map((group) => (
                <section key={group.key} className="mb-2" aria-label={group.label} data-testid={`sidebar-apps-group-${group.key}`}>
                    <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1">
                        <h2 className={`m-0 ${SECTION_LBL}`}>{group.label}</h2>
                        {group.all && (
                            <button
                                type="button"
                                onClick={group.all.onClick}
                                aria-label={group.all.ariaLabel}
                                className="rounded-[var(--ui-radius-sm)] px-1 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
                                data-testid={`sidebar-apps-all-${group.key}`}
                            >
                                {group.all.label}
                            </button>
                        )}
                    </div>
                    {group.children.map((item) => <ItemRow key={item.key} item={item} />)}
                </section>
            ))}
        </div>
    );
}
