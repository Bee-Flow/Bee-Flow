// A person's own menu for the tests of its rows, its list and its dialogs: a layout drawn by the real menuView, with
// every change a spy. What useOwnMenu itself does with a change is tested through the sidebar.
import { AppWindow, CheckSquare, ClipboardList, Mic, type LucideIcon } from 'lucide-react';
import { vi } from 'vitest';
import type { Project } from '@/api/queries/projects';
import type { MoreId, MorePlace } from '@/authedApp/morePlaces';
import { tParams } from '@/test/i18n';
import { EMPTY_LAYOUT, hasLeaf, leafKey, type MenuLayout } from './menuLayout';
import { menuView, type MenuSources } from './menuView';
import type { OwnRowsContext } from './OwnRows';
import type { OwnMenu } from './useOwnMenu';

const ICONS: Partial<Record<MoreId, LucideIcon>> = { tasks: CheckSquare, meetings: Mic, forms: ClipboardList };

export const menuPlace = (id: MoreId, label: string, list = false): MorePlace => ({
    id, group: 'work', label, line: '', Icon: ICONS[id] ?? AppWindow, page: id, href: `/app/${id}`, pinnable: true, list,
});

const MENU_PLACES: MorePlace[] = [
    menuPlace('tasks', 'Tasks'), menuPlace('meetings', 'Meetings', true), menuPlace('apps', 'Applications', true), menuPlace('forms', 'Forms', true),
];

export const menuSources = (over: Partial<MenuSources> = {}): MenuSources => ({
    places: MENU_PLACES,
    showProjects: true,
    projects: [{ id: 'p1', name: 'Launch' }, { id: 'p2', name: 'Audit' }] as Project[],
    pinnedProjectIds: ['p1'],
    agents: [{ id: 'ag1', name: 'Helper' }, { id: 'ag2', name: 'Writer' }],
    favorites: ['ag1'],
    lists: { apps: [{ id: 'a1', name: 'Hours', description: 'Log your hours' }, { id: 'a2', name: 'Leave' }], forms: [{ id: 'f1', title: 'Expenses' }], webpages: null, meetings: null },
    links: { studio: [], admin: [] },
    ...over,
});

/** The menu of `layout` over `sources`, with nothing on screen and no dialog open. */
export function fakeOwnMenu(layout: Partial<MenuLayout> = {}, sources: MenuSources = menuSources(), over: Partial<OwnMenu> = {}): OwnMenu {
    const full: MenuLayout = { ...EMPTY_LAYOUT, ...layout };
    return {
        layout: full,
        view: menuView(full, sources, { activeMore: null, pathname: '/app', activeProjectId: null, activeAgentId: null }),
        sources,
        isKept: (leaf) => {
            if (leaf.kind === 'project') return sources.pinnedProjectIds.includes(leaf.id);
            if (leaf.kind === 'agent') return sources.favorites.includes(leaf.id);
            return hasLeaf(full, leafKey(leaf));
        },
        keep: vi.fn(),
        remove: vi.fn(),
        shift: vi.fn(),
        addGroup: vi.fn(() => 'g9'),
        addSubMenu: vi.fn(() => 'm9'),
        rename: vi.fn(),
        removeGroup: vi.fn(),
        shiftGroup: vi.fn(),
        naming: null,
        setNaming: vi.fn(),
        adding: null,
        setAdding: vi.fn(),
        wantsAdminPages: false,
        ...over,
    };
}

export const rowsContext = (own: OwnMenu, over: Partial<OwnRowsContext> = {}): OwnRowsContext => ({
    t: tParams, own, isMobile: false, onOpen: vi.fn(), onNavigate: vi.fn(), ...over,
});
