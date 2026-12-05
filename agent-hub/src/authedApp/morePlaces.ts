// The places behind "More": what a person chooses to keep in their menu or not (Tasks, Meetings, what colleagues publish), and learning. Help is a section of Settings. One list, so the menu, the
// overview page (/app/more) and the search always name the same places for the same person.
import { isMyTasksPath } from '@/utils/projectRoutes';
import { AppWindow, CheckSquare, ClipboardList, Globe, GraduationCap, Mic, ShieldCheck, type LucideIcon } from 'lucide-react';

type Translate = (key: string, fallback?: string) => string;

export type MoreId = 'tasks' | 'meetings' | 'apps' | 'forms' | 'webpages' | 'approvals' | 'learning';
/** The ones that may be kept in the menu: all of them. */
export type PinnableId = MoreId;
/** What is on screen of More: one of its places, or its own page. */
export type ActivePlace = MoreId | 'overview';
export type MoreGroup = 'work' | 'learn';

/** What of More this person has: the rights, and for what colleagues publish also that there is something to open. */
export interface MoreAccess {
    /** Meetings' gate (licence and right); the person's own Simple Mode leaves it out. */
    meetings: boolean;
    /** Tasks share the gate of Projects (licence, flag, not Simple Mode). */
    tasks: boolean;
    apps: boolean;
    forms: boolean;
    webpages: boolean;
    approvals: boolean;
    learning: boolean;
    /** The person's own Simple Mode leaves Meetings out. */
    simpleMode: boolean;
    /** Webpages and the Learning Center are pages for a computer. */
    isMobile: boolean;
}

export interface MorePlace {
    id: MoreId;
    group: MoreGroup;
    label: string;
    /** One line that says what it is for. */
    line: string;
    Icon: LucideIcon;
    /** The page name the app's navigation takes. */
    page: string;
    /** Its address, for a real link. */
    href: string;
    /** May be kept in the menu. */
    pinnable: boolean;
    /** It holds many things (apps, forms, webpages, meetings): kept in the menu, its row opens a list to search. */
    list: boolean;
}

interface Def {
    id: MoreId;
    group: MoreGroup;
    label: readonly [key: string, en: string];
    line: readonly [key: string, en: string];
    Icon: LucideIcon;
    page: string;
    href: string;
    list?: boolean;
    has: (a: MoreAccess) => boolean;
}

const DEFS: readonly Def[] = [
    {
        id: 'tasks', group: 'work', Icon: CheckSquare, page: 'tasks', href: '/app/tasks',
        label: ['my_work.title', 'Tasks'], line: ['more_menu.tasks_line', 'Your tasks, as a list, a board or a planning.'],
        has: (a) => a.tasks,
    },
    {
        id: 'meetings', group: 'work', Icon: Mic, page: 'meetings', href: '/app/meetings', list: true,
        label: ['shell.places.meetings', 'Meetings'], line: ['more_menu.meetings_line', 'Record a meeting, and read back what was said and agreed.'],
        has: (a) => a.meetings && !a.simpleMode,
    },
    {
        id: 'apps', group: 'work', Icon: AppWindow, page: 'apps', href: '/app/apps/list', list: true,
        label: ['toolbox.tab.apps', 'Applications'], line: ['toolbox.start.apps_line', 'Small tools built for your organisation.'],
        has: (a) => a.apps,
    },
    {
        id: 'forms', group: 'work', Icon: ClipboardList, page: 'forms', href: '/app/forms', list: true,
        label: ['toolbox.tab.forms', 'Forms'], line: ['toolbox.start.forms_line', 'Forms to fill in, and what they set in motion.'],
        has: (a) => a.forms,
    },
    {
        id: 'webpages', group: 'work', Icon: Globe, page: 'webpages', href: '/app/apps/webpages', list: true,
        label: ['toolbox.tab.webpages', 'Webpages'], line: ['toolbox.start.webpages_line', 'Pages made with Bee, to open and to share.'],
        has: (a) => a.webpages && !a.isMobile,
    },
    {
        id: 'approvals', group: 'work', Icon: ShieldCheck, page: 'studio/approvals', href: '/app/approvals',
        label: ['sidebar.approvals', 'Approvals'], line: ['more_menu.approvals_line', 'What you decided and what waits for you.'],
        has: (a) => a.approvals,
    },
    {
        id: 'learning', group: 'learn', Icon: GraduationCap, page: 'learn', href: '/app/learn',
        label: ['more_menu.learning', 'Learning Center'], line: ['more_menu.learning_line', 'Short lessons, at your own pace.'],
        has: (a) => a.learning && !a.isMobile,
    },
];

export const PINNABLE_IDS: readonly PinnableId[] = ['tasks', 'meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning'];

const pinnable = (id: MoreId): id is PinnableId => PINNABLE_IDS.some((known) => known === id);

/** The places of More this person has, in their fixed order. */
export function morePlaces(t: Translate, access: MoreAccess): MorePlace[] {
    return DEFS.filter((d) => d.has(access)).map(({ id, group, label, line, Icon, page, href, list }) => ({
        id, group, Icon, page, href, label: t(...label), line: t(...line), pinnable: pinnable(id), list: !!list,
    }));
}

/** The places under their two headings; a group with nothing in it is left out. */
export function moreGroups(t: Translate, places: readonly MorePlace[]): Array<{ id: MoreGroup; label: string; places: MorePlace[] }> {
    const groups = [
        { id: 'work' as const, label: t('more_menu.work', 'For your work') },
        { id: 'learn' as const, label: t('more_menu.learn', 'Learn') },
    ];
    return groups.map((g) => ({ ...g, places: places.filter((p) => p.group === g.id) })).filter((g) => g.places.length > 0);
}

/** The places kept in the menu, in the order of More (a kept place this person has no more is not drawn). */
export const pinnedMore = (places: readonly MorePlace[], pins: readonly PinnableId[]): MorePlace[] => places.filter((p) => pins.some((id) => id === p.id));

export interface MoreScreen {
    currentPage: string;
    showSettings?: boolean;
    /** The section of Settings on screen (authedApp/settingsRoutes settingsTabFromPath). */
    settingsTab?: string | null;
    /** The section of Studio on screen. */
    studioSection?: string | null;
    /** The address on screen: Tasks and Projects are one page, told apart by it. */
    pathname?: string | null;
    /** The Agents page is drawn above Projects (and so above Tasks): then Agents is where you are. */
    showMarketplace?: boolean;
}

const PAGE_PLACE: Readonly<Record<string, ActivePlace>> = {
    toolbox: 'overview', meetings: 'meetings', apps: 'apps', appRun: 'apps', forms: 'forms', formView: 'forms', webpages: 'webpages',
};
const SETTINGS_PLACE: Readonly<Record<string, ActivePlace>> = { learning: 'learning' };

/** The place of More on screen ("overview" is its own page), or null. */
export function activeMore(s: MoreScreen): ActivePlace | null {
    if (s.showSettings) return SETTINGS_PLACE[s.settingsTab ?? ''] ?? null;
    if (s.currentPage === 'studio') return s.studioSection === 'approvals' ? 'approvals' : null;
    if (s.currentPage === 'projects') return isMyTasksPath(s.pathname) && !s.showMarketplace ? 'tasks' : null;
    return PAGE_PLACE[s.currentPage] ?? null;
}

/**
 * What is lit in the menu for it, exactly one thing: the place's own row when it is kept there, otherwise More.
 */
export function moreLit(active: ActivePlace | null, kept: readonly Pick<MorePlace, 'id'>[]): { pinned: MoreId | null; more: boolean } {
    const pinned = kept.find((p) => p.id === active)?.id ?? null;
    return { pinned, more: !pinned && active !== null };
}
