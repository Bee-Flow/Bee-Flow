import { act, render as rtlRender, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetChatListFilter, setChatListAgent } from './sidebar/chatListFilter';
import type { ComponentProps } from 'react';
afterEach(() => { resetChatListFilter(); });

// The shell around the nav rows: how menus close, what stays pinned, what the
// collapsed rail offers, which rows a member gets and where Studio, Apps and
// approvals went when the menu became compact. Licence, entitlements and
// polls are stubbed the way Sidebar.studioNav.test.jsx stubs them.

const { licenseMock, storeMock, fetchMock, appsMock, entMock } = vi.hoisted(() => ({
    // The person's own grants (can) and what the organisation has (orgHas); everything by default.
    entMock: { can: (_id: string): boolean => true, orgHas: (_id: string): boolean => true },
    licenseMock: { hasFeature: (_f: string): boolean => true },
    // The published apps; the menu-closing cases publish one so the Toolbox row has a panel to open.
    appsMock: { apps: [] as Array<{ id: string; name: string; isPublished: boolean }> },
    storeMock: { data: {} as Record<string, string> },
    // What the server answers per path; nothing by default (every read misses).
    fetchMock: { answers: {} as Record<string, unknown> },
}));

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../appearance/ThemeContext', () => ({ useTheme: () => ({}) }));
vi.mock('../licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (f: string) => licenseMock.hasFeature(f), deploymentMode: 'cloud' }),
}));
vi.mock('../licensing/EntitlementsContext', () => ({
    useEntitlements: () => ({ can: (id: string) => entMock.can(id), orgHas: (id: string) => entMock.orgHas(id), lockReason: () => null, loading: false, error: null }),
}));
vi.mock('../../utils/helpers', () => ({
    API_BASE: '',
    authFetch: async (url: string) => {
        const answer = fetchMock.answers[String(url).split('?')[0]];
        return answer === undefined ? { ok: false } : { ok: true, status: 200, json: async () => answer };
    },
}));
vi.mock('../../utils/scopedStorage', () => ({
    default: {
        getItem: (k: string) => storeMock.data[k] ?? null,
        setItem: (k: string, v: string) => { storeMock.data[k] = v; },
    },
    getCurrentUser: () => null,
}));
vi.mock('./NotificationCenter', () => ({ default: () => <span data-testid="bell" /> }));
vi.mock('../icons/AppIcon', () => ({ default: () => <span /> }));
vi.mock('../../moduleRuntime/registry', () => ({ useRuntimeStudioApps: () => [] }));
vi.mock('../admin/Studio/AppStudio/studioAppsApi', () => ({
    studioAppsApi: { listAccessible: async () => ({ apps: appsMock.apps }), listMine: async () => ({ apps: [] }) },
}));

import Sidebar from './Sidebar';
import { queryWrapper } from '../../test/queryWrapper';

type Props = Partial<ComponentProps<typeof Sidebar>>;
const ADMIN = { id: 'u1', isAdmin: true, permissions: ['all'] };
const baseProps = (props: Props): ComponentProps<typeof Sidebar> => ({
    isOpen: true,
    toggleSidebar: () => {},
    user: ADMIN,
    hasPermission: () => true,
    onNavigate: vi.fn(),
    currentPage: 'agents',
    onDirectChat: () => {},
    onOpenMarketplace: () => {},
    onOpenSearch: () => {},
    onLogout: () => {},
    ...props,
} as ComponentProps<typeof Sidebar>);
const renderSidebar = (props: Props = {}) => {
    const wrapper = queryWrapper();
    const view = rtlRender(<Sidebar {...baseProps(props)} />, { wrapper });
    return { ...view, rerenderWith: (next: Props) => view.rerender(<Sidebar {...baseProps(next)} />) };
};


beforeEach(() => {
    cleanup();
    // Without the webpages licence: someone who may make webpages gets the Toolbox row for that alone.
    licenseMock.hasFeature = (f) => f !== 'webpages';
    entMock.can = () => true;
    entMock.orgHas = () => true;
    storeMock.data = {};
    fetchMock.answers = {};
    appsMock.apps = [];
});

describe('Sidebar — menus close like menus', () => {
    it('Escape closes the profile menu', async () => {
        const user = userEvent.setup();
        renderSidebar();
        await user.click(screen.getByTestId('sidebar-profile'));
        expect(screen.getByTestId('profile-menu')).toBeTruthy();
        await user.keyboard('{Escape}');
        expect(screen.queryByTestId('profile-menu')).toBeNull();
    });
});

// Agents, Cowork, Documents and Projects; everything else (Tasks and Meetings too) is under More, or in the menu for whoever keeps it there.
const PLACES = ['agents', 'cowork', 'documents', 'projects'];

describe('Sidebar — one shell: New chat, Search, the places', () => {
    const navRows = () => [...screen.getByTestId('main-navigation').querySelectorAll('[data-testid^="nav-"]')].map(el => el.getAttribute('data-testid'));

    it('has the places and More as its only rows, even for someone with every right; nothing of it scrolls', () => {
        renderSidebar({ chatHistoryMode: 'all-chats', allAgentConversations: [] });
        const lists = screen.getByTestId('sidebar-lists');
        expect(navRows()).toEqual([...PLACES, 'more'].map(k => `nav-${k}`));
        for (const gone of ['approvals', 'forms']) expect(screen.queryByTestId(`nav-${gone}`), gone).toBeNull();
        for (const key of [...PLACES, 'more']) expect(lists.contains(screen.getByTestId(`nav-${key}`)), key).toBe(false);
        expect(lists.contains(screen.getByTestId('sidebar-recent-chats'))).toBe(true);
    });

    it('has the same rows however much is published: what there is, is under More', async () => {
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        storeMock.data.sidebar_has_forms = '1';
        fetchMock.answers['/api/automation/forms'] = { forms: [{ id: 'f1', title: 'Leave request', live: true, canOpen: true }] };
        renderSidebar();
        await userEvent.click(screen.getByTestId('nav-more'));
        expect(await screen.findByTestId('more-apps')).toBeTruthy();
        expect(screen.getByTestId('more-forms')).toBeTruthy();
        expect(navRows()).toEqual([...PLACES, 'more'].map(k => `nav-${k}`));
    });

    it.each(['toolbox', 'apps', 'appRun', 'forms', 'formView', 'webpages'])('lights More, and only More, on %s, and keeps New chat and the chats', (currentPage) => {
        renderSidebar({ currentPage });
        const lit = [...screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]:not([data-testid^="workspace-switch-"])')].map(el => el.getAttribute('data-testid'));
        expect(lit).toEqual(['nav-more']);
        expect(screen.getByTestId('sidebar-new-chat')).toBeTruthy();
        expect(screen.getByTestId('sidebar-recent-chats')).toBeTruthy();
        expect(screen.getByTestId('workspace-switch-chats')).toHaveAttribute('aria-current', 'page');
    });

    it('has no Tasks and no Meetings row of its own: they are under More, which is lit on their page', () => {
        renderSidebar({ currentPage: 'meetings' });
        expect(screen.queryByTestId('nav-meetings')).toBeNull();
        expect(screen.queryByTestId('nav-tasks')).toBeNull();
        const lit = [...screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]:not([data-testid^="workspace-switch-"])')].map(el => el.getAttribute('data-testid'));
        expect(lit).toEqual(['nav-more']);
    });

    it('lights Meetings, and only Meetings, on the meetings page for someone who keeps it in the menu', () => {
        storeMock.data.sidebar_menu_layout = JSON.stringify({ top: [{ kind: 'place', id: 'meetings' }], pinned: [], groups: [] });
        renderSidebar({ currentPage: 'meetings' });
        const lit = [...screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]:not([data-testid^="workspace-switch-"])')].map(el => el.getAttribute('data-testid'));
        expect(lit).toEqual(['nav-meetings']);
    });

    it.each([['/app/learn', true], ['/app/settings/help_support', false], ['/app/settings/memory', false]])('on %s lights More or the account, never both', (path, more) => {
        window.history.replaceState(null, '', path);
        renderSidebar({ showSettings: true, currentPage: 'settings' });
        expect(screen.getByTestId('nav-more').getAttribute('aria-current')).toBe(more ? 'page' : null);
        expect(screen.getByTestId('sidebar-profile').getAttribute('data-selected')).toBe(more ? null : 'true');
        window.history.replaceState(null, '', '/');
    });

    it('keeps Studio out of the places: it is the other half of the switch in the header, two words that stand in place of the name', () => {
        renderSidebar();
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        // Open, the menu is one column: no icon rail beside it.
        expect(screen.queryByTestId('shell-rail')).toBeNull();
        const header = screen.getByTestId('sidebar-panel-title').parentElement!;
        const sides = within(header).getByTestId('workspace-switch');
        expect(sides).toHaveAttribute('data-layout', 'header');
        expect(within(sides).getByRole('button', { name: 'Studio' })).not.toHaveAttribute('aria-current');
        expect(within(sides).getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
        // Changed on purpose (shell integration): a platform admin also has the Admin half (Sidebar.admin.test.tsx).
        expect(within(sides).getAllByRole('button').map(b => b.textContent)).toEqual(['Chat', 'Studio', 'Admin']);
        // For a screen reader the menu still has its heading.
        expect(screen.getByTestId('sidebar-panel-title')).toHaveTextContent('Chat');
        expect(screen.getByTestId('sidebar-panel-title')).toHaveClass('sr-only');
    });

    it('orders the header as collapse, the heading, the switch', () => {
        renderSidebar();
        const header = screen.getByTestId('sidebar-panel-title').parentElement!;
        expect([...header.children].map(el => el.getAttribute('data-testid'))).toEqual(['toggle-sidebar', 'sidebar-panel-title', 'workspace-switch']);
    });

    it('collapsed, the switch stands upright in the rail and opens Studio', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ isOpen: false, onNavigate });
        await user.click(screen.getByTestId('workspace-switch-studio'));
        expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(/^studio\//));
    });

    it('counts on Cowork everything that waits: the assignments and the approvals, as the bell does', async () => {
        const running = { id: 'w2', title: 'Inbox sorting', isActive: true, lastStatus: 'running', currentRunStartedAt: new Date().toISOString() };
        fetchMock.answers = {
            '/api/cowork': { schedules: [{ id: 'w1', title: 'Weekly digest', isActive: true, lastStatus: 'success' }, running] },
            '/api/cowork/needs-you': { needs: [{ kind: 'review', itemId: 'w1', title: 'Weekly digest', runId: 'run-1', since: null, reason: 'Which week?', plan: null }] },
            '/api/automation/approvals/facets': { facets: { status: { pending: 2 } } },
        };
        renderSidebar();
        await waitFor(() => expect(screen.getByTestId('nav-cowork')).toHaveAccessibleName('Cowork (3)'));
        // One of the two runs now: the running line is there (RunningLine.test.tsx has its words).
        expect(screen.getByTestId('sidebar-running')).toBeTruthy();
    });

    it('"New chat" is a button that is never the selected row, and Search opens the one search', async () => {
        const user = userEvent.setup();
        const onDirectChat = vi.fn();
        const onOpenSearch = vi.fn();
        renderSidebar({ onDirectChat, onOpenSearch, directChatMode: true, directConversations: [] });
        expect(screen.getByTestId('sidebar-new-chat')).not.toHaveAttribute('aria-current');
        await user.click(screen.getByTestId('sidebar-new-chat'));
        expect(onDirectChat).toHaveBeenCalled();
        expect(screen.getByTestId('sidebar-search')).toHaveTextContent(/Ctrl K|⌘K/);
        // No keyboard on a phone or a touch screen: the shortcut is not shown there.
        expect(screen.getByTestId('search-shortcut')).toHaveClass('max-md:hidden', 'pointer-coarse:hidden');
        await user.click(screen.getByTestId('sidebar-search'));
        expect(onOpenSearch).toHaveBeenCalled();
    });

    it('collapsed, is the icon rail alone: the sides, the bell and the account, each named', () => {
        renderSidebar({ isOpen: false });
        expect(screen.queryByTestId('sidebar')).toBeNull();
        const rail = screen.getByTestId('shell-rail');
        expect(rail).toHaveClass('w-14');
        expect(within(rail).getByRole('button', { name: 'Chat' })).toBeTruthy();
        expect(within(rail).getByTestId('bell')).toBeTruthy();
        expect(within(rail).getByTestId('sidebar-profile')).toBeTruthy();
        // No logo; the switch comes before the places: one switch, not two more places.
        expect(rail.querySelector('img')).toBeNull();
        const order = [...rail.querySelectorAll('[data-testid="workspace-switch"], [data-testid="shell-rail-places"]')].map((el) => el.getAttribute('data-testid'));
        expect(order).toEqual(['workspace-switch', 'shell-rail-places']);
        expect(within(rail).getByTestId('workspace-switch')).toHaveAttribute('data-layout', 'rail');
    });

    it('collapsed, offers an expand control on the rail and names every side in a tooltip', async () => {
        const toggleSidebar = vi.fn();
        renderSidebar({ isOpen: false, toggleSidebar });
        // Expand is the first thing on the rail, where the open menu has its collapse control.
        const rail = screen.getByTestId('shell-rail');
        expect(rail.firstElementChild).toBe(screen.getByTestId('expand-sidebar-control'));
        await userEvent.click(screen.getByTestId('expand-sidebar-control'));
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
        const chat = screen.getByTestId('workspace-switch-chats');
        expect(within(chat).getByTestId('rail-tooltip').textContent).toBe(chat.getAttribute('aria-label'));
    });

    it('collapses from the keyboard too', async () => {
        const user = userEvent.setup();
        const toggleSidebar = vi.fn();
        renderSidebar({ toggleSidebar });
        screen.getByTestId('toggle-sidebar').focus();
        await user.keyboard('{Enter}');
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
    });

    it('selects a place by the home of what is on screen: a chat in a project selects Projects', () => {
        renderSidebar({ directChatMode: true, currentDirectConversation: { id: 'c1' }, activeProject: { id: 'p1' } });
        expect(screen.getByTestId('nav-projects')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByTestId('nav-chats')).toBeNull();
    });

    it('selects nothing on Settings', () => {
        renderSidebar({ showSettings: true, currentPage: 'settings' });
        for (const key of PLACES) expect(screen.getByTestId(`nav-${key}`), key).not.toHaveAttribute('aria-current');
    });
});

describe('Sidebar — the shut menu', () => {
    it('reaches every place, with the Cowork count, and opens More beside it', async () => {
        const onNavigate = vi.fn();
        fetchMock.answers['/api/automation/approvals/facets'] = { facets: { status: { pending: 2 } } };
        renderSidebar({ isOpen: false, onNavigate });
        const rail = within(screen.getByTestId('shell-rail-places'));
        await waitFor(() => expect(rail.getByTestId('nav-cowork')).toHaveTextContent('2'));
        await userEvent.click(rail.getByTestId('nav-documents'));
        expect(onNavigate).toHaveBeenCalledWith('documents');
        await userEvent.click(rail.getByTestId('nav-more'));
        await userEvent.click(screen.getByTestId('more-learning'));
        expect(onNavigate).toHaveBeenCalledWith('learn');
    });

    it('shows what the person keeps in the menu as icons, what is in their categories too', async () => {
        storeMock.data.sidebar_menu_layout = JSON.stringify({
            top: [{ kind: 'place', id: 'learning' }], pinned: [],
            groups: [{ id: 'g1', label: 'Handy', items: [{ kind: 'place', id: 'meetings' }] }],
        });
        const onNavigate = vi.fn();
        renderSidebar({ isOpen: false, onNavigate });
        const rail = within(screen.getByTestId('shell-rail-places'));
        expect(rail.getByTestId('nav-meetings')).toHaveAccessibleName('Meetings');
        await userEvent.click(rail.getByTestId('nav-learning'));
        expect(onNavigate).toHaveBeenCalledWith('learn');
    });

    it('in Studio shows Studio\'s sections as icons, the one on screen lit; the switch is the way out', async () => {
        const onNavigate = vi.fn();
        renderSidebar({ isOpen: false, currentPage: 'studio', studioRoute: { section: 'agents' }, onNavigate });
        const rail = within(screen.getByTestId('shell-rail-places'));
        expect(rail.queryByTestId('nav-agents')).toBeNull();
        expect(rail.getByTestId('rail-icon-agents')).toHaveAttribute('aria-current', 'page');
        await userEvent.click(rail.getByTestId('rail-icon-start'));
        expect(onNavigate).toHaveBeenCalledWith('studio/start');
        expect(screen.getByTestId('workspace-switch-chats')).toBeTruthy();
    });
});

describe('Sidebar — the bell in every menu', () => {
    it('in Studio the menu has the same header and keeps the bell and the account at its foot', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents' } });
        const studio = screen.getByTestId('studio-rail');
        expect(screen.queryByTestId('shell-rail')).toBeNull();
        const header = within(studio).getByTestId('sidebar-panel-title').parentElement!;
        expect([...header.children].map(el => el.getAttribute('data-testid'))).toEqual(['toggle-sidebar', 'sidebar-panel-title', 'workspace-switch']);
        expect(within(studio).getByTestId('sidebar-panel-title')).toHaveTextContent('Studio');
        expect(within(studio).getByTestId('workspace-switch-studio')).toHaveAttribute('aria-current', 'page');
        expect(within(studio).getByTestId('bell')).toBeTruthy();
        expect(within(studio).getByTestId('sidebar-profile')).toBeTruthy();
    });

    it('shut, Studio leaves the icon rail with the switch, the bell and the account', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents' }, isOpen: false });
        expect(screen.queryByTestId('studio-rail')).toBeNull();
        const rail = within(screen.getByTestId('shell-rail'));
        expect(rail.getByTestId('workspace-switch')).toHaveAttribute('data-layout', 'rail');
        expect(rail.getByTestId('bell')).toBeTruthy();
        expect(rail.getByTestId('sidebar-profile')).toBeTruthy();
    });
});

describe('Sidebar — More', () => {
    const openMore = async () => { await userEvent.click(screen.getByTestId('nav-more')); return within(screen.getByTestId('more-panel')); };
    const lines = () => [...screen.getByTestId('more-panel').querySelectorAll('a')].map(a => a.getAttribute('data-testid'));

    it('opens on a click, lists what this person has under two headings, and a line opens its page', async () => {
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        expect(screen.queryByTestId('more-panel')).toBeNull();
        const more = await openMore();
        expect(screen.getByTestId('nav-more')).toHaveAttribute('aria-expanded', 'true');
        expect(lines()).toEqual(['more-tasks', 'more-meetings', 'more-learning', 'more-settings', 'more-all']);
        expect(more.getByTestId('more-learning')).toHaveAttribute('href', '/app/learn');
        await userEvent.click(more.getByTestId('more-learning'));
        expect(onNavigate).toHaveBeenCalledWith('learn');
        expect(screen.queryByTestId('more-panel')).toBeNull();
    });

    it('is not there for someone with nothing behind it: Help is a section of Settings', async () => {
        licenseMock.hasFeature = () => false;
        entMock.can = () => false;
        renderSidebar(memberProps({ user: { id: 'm2', permissions: [] }, hasPermission: () => false }));
        expect(await screen.findByTestId('sidebar-new-chat')).toBeInTheDocument();
        expect(screen.queryByTestId('nav-more')).toBeNull();
    });

    it('opened with the mouse, chooses no line (so no pin stays up); opened from the keyboard, starts on the first line', async () => {
        const user = userEvent.setup();
        renderSidebar();
        await user.click(screen.getByTestId('nav-more'));
        expect(screen.getByTestId('more-panel')).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.getByTestId('nav-more')).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(screen.getByTestId('more-panel').querySelector('a')).toHaveFocus();
    });

    it('closes on Escape and gives the focus back, without closing what is under it', async () => {
        const user = userEvent.setup();
        const under = vi.fn();
        document.addEventListener('keydown', under);
        renderSidebar();
        await openMore();
        await user.keyboard('{Escape}');
        expect(screen.queryByTestId('more-panel')).toBeNull();
        expect(screen.getByTestId('nav-more')).toHaveFocus();
        expect(under).not.toHaveBeenCalled();
        document.removeEventListener('keydown', under);
    });

    it('hands the focus back to More when Tab leaves its last line (or Shift+Tab its first), and closes', async () => {
        const user = userEvent.setup();
        renderSidebar();
        const more = await openMore();
        more.getByTestId('more-all').focus();
        await user.tab();
        expect(screen.queryByTestId('more-panel')).toBeNull();
        expect(screen.getByTestId('nav-more')).toHaveFocus();
        const again = await openMore();
        again.getByTestId('more-tasks').focus();
        await user.tab({ shift: true });
        expect(screen.queryByTestId('more-panel')).toBeNull();
        expect(screen.getByTestId('nav-more')).toHaveFocus();
    });

    it('puts the focus on the page it opened, not on nothing', async () => {
        const main = document.createElement('main');
        main.id = 'main';
        main.tabIndex = -1;
        document.body.append(main);
        renderSidebar({ onNavigate: vi.fn() });
        const more = await openMore();
        await userEvent.click(more.getByTestId('more-learning'));
        await waitFor(() => expect(main).toHaveFocus());
        main.remove();
    });

    it('closes on a press beside it', async () => {
        renderSidebar();
        await openMore();
        await userEvent.click(screen.getByTestId('main-navigation'));
        expect(screen.queryByTestId('more-panel')).toBeNull();
    });

    it('keeps a place in the menu from its pin: a row under the places, lit on its page in place of More', async () => {
        const view = renderSidebar();
        const more = await openMore();
        expect(more.queryByTestId('more-pin-help')).toBeNull();
        await userEvent.click(more.getByTestId('more-pin-learning'));
        const rows = [...screen.getByTestId('main-navigation').querySelectorAll('[data-testid^="nav-"]')].map(el => el.getAttribute('data-testid'));
        expect(rows).toEqual([...PLACES, 'learning', 'more'].map(k => `nav-${k}`));
        view.unmount();
        window.history.replaceState(null, '', '/app/learn');
        renderSidebar({ showSettings: true, currentPage: 'settings' });
        expect(screen.getByTestId('nav-learning')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('nav-more')).not.toHaveAttribute('aria-current');
        window.history.replaceState(null, '', '/');
    });

    it('draws no row for a place that is kept but not theirs any more, and keeps the pin', () => {
        storeMock.data.sidebar_more_pins = '["learning"]';
        entMock.can = (id: string) => id !== 'learning_center';
        renderSidebar();
        expect(screen.queryByTestId('nav-learning')).toBeNull();
        expect(storeMock.data.sidebar_more_pins).toBe('["learning"]');
    });

    it('Approvals light More, or their own row once kept, and never Cowork', () => {
        fetchMock.answers['/api/automation/approvals/facets'] = { facets: { status: { approved: 1 } } };
        storeMock.data.sidebar_has_approvals = '1';
        const member = memberProps({
            user: { id: 'm1', permissions: ['use_approvals'] }, hasPermission: (p: string) => p === 'use_approvals',
            currentPage: 'studio', studioRoute: { section: 'approvals' },
        });
        const { unmount } = renderSidebar(member);
        expect(screen.getByTestId('nav-more')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('nav-cowork')).not.toHaveAttribute('aria-current');
        unmount();
        storeMock.data.sidebar_more_pins = '["approvals"]';
        renderSidebar(member);
        expect(screen.getByTestId('nav-approvals')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('nav-more')).not.toHaveAttribute('aria-current');
        expect(screen.getByTestId('nav-cowork')).not.toHaveAttribute('aria-current');
    });

    it('on a phone opens its page: there is no room beside the menu', async () => {
        const onNavigate = vi.fn();
        // On a phone the pages for a computer (Webpages, the Learning Center) are left out: something published keeps More.
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        storeMock.data.sidebar_has_apps = '1';
        renderSidebar({ isMobile: true, onNavigate });
        await userEvent.click(await screen.findByTestId('nav-more'));
        expect(screen.queryByTestId('more-panel')).toBeNull();
        expect(onNavigate).toHaveBeenCalledWith('toolbox');
    });

    it('does not offer Meetings without the meeting notes licence, nor in Simple Mode', async () => {
        licenseMock.hasFeature = (f) => f !== 'meeting_notes' && f !== 'webpages';
        const { unmount } = renderSidebar();
        expect(screen.queryByTestId('nav-meetings')).toBeNull();
        unmount();
        licenseMock.hasFeature = (f) => f !== 'webpages';
        renderSidebar({ user: { ...ADMIN, simpleMode: true } });
        expect(screen.queryByTestId('nav-meetings')).toBeNull();
    });

    const MEMBER_PERMS = ['use_meeting_notes', 'use_datatables'];
    const memberProps = (props: Props = {}): Props => ({
        user: { id: 'm1', displayName: 'Sanne de Vries', orgRole: 'member', permissions: MEMBER_PERMS, canUseFeature: { meeting_notes: true, automations: true } },
        hasPermission: (p: string) => MEMBER_PERMS.includes(p),
        ...props,
    });

    it('a member has the same menu as everyone, without the switch and without Studio', () => {
        renderSidebar(memberProps());
        expect(screen.queryByTestId('shell-rail')).toBeNull();
        expect(screen.queryByTestId('workspace-switch')).toBeNull();
        expect(document.querySelector('[data-tour="nav-studio"]')).toBeNull();
        const places = within(screen.getByTestId('main-navigation'));
        expect(places.getByTestId('nav-documents')).toBeTruthy();
        expect(places.getByTestId('nav-more')).toBeTruthy();
    });

    it('a member outside the App Studio group opens the apps published to them, and gets no Studio', async () => {
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        // App Studio is given to the group that builds: not to this member, but the organisation has it.
        entMock.can = (id) => id !== 'app_studio';
        entMock.orgHas = () => true;
        const perms = [...MEMBER_PERMS, 'use_apps'];
        renderSidebar(memberProps({ user: { id: 'm1', orgRole: 'member', permissions: perms }, hasPermission: (p: string) => perms.includes(p) }));
        await openMore();
        expect(await screen.findByTestId('more-apps')).toBeTruthy();
        expect(document.querySelector('[data-tour="nav-studio"]')).toBeNull();
        expect(screen.queryByTestId('workspace-switch-studio')).toBeNull();
    });

    it('the one menu is headed by the product, and carries the bell and the account itself, the account by name', () => {
        renderSidebar(memberProps());
        const menu = within(screen.getByTestId('sidebar'));
        expect(menu.getByTestId('sidebar-panel-title').textContent).toBe('Bee Flow');
        expect(menu.queryByTestId('workspace-switch')).toBeNull();
        expect(menu.getByTestId('bell')).toBeTruthy();
        expect(within(menu.getByTestId('sidebar-profile')).getByText('Sanne de Vries')).toBeTruthy();
    });

    it('shut, the menu leaves a rail with expand, New chat, Search, the places, More, the bell and the account, and no switch', async () => {
        const onDirectChat = vi.fn();
        const onOpenSearch = vi.fn();
        renderSidebar(memberProps({ isOpen: false, onDirectChat, onOpenSearch }));
        const rail = within(screen.getByTestId('shell-rail'));
        expect(rail.queryByTestId('workspace-switch')).toBeNull();
        expect(rail.getByTestId('expand-sidebar-control')).toBeTruthy();
        for (const key of [...PLACES, 'more']) expect(rail.getByTestId(`nav-${key}`), key).toHaveAccessibleName();
        await userEvent.click(rail.getByTestId('sidebar-new-chat'));
        await userEvent.click(rail.getByTestId('sidebar-search'));
        expect(onDirectChat).toHaveBeenCalledTimes(1);
        expect(onOpenSearch).toHaveBeenCalledTimes(1);
        expect(rail.getByTestId('bell')).toBeTruthy();
        expect(rail.getByTestId('sidebar-profile')).toBeTruthy();
    });
});

describe('Sidebar — Pinned and Recent chats', () => {
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const convs = [
        { id: 'c1', title: 'Contract review', agent_id: 'ag1', agent_name: 'Contracts', updated_at: at(1) },
        { id: 'c2', title: 'Lunch plan', _source: 'direct', updated_at: at(2), pinned: true },
        { id: 'c3', title: 'Tax question', agent_id: 'ag2', agent_name: 'Tax', updated_at: at(3), project_id: 'p1' },
    ];
    const agents = [{ id: 'ag1', name: 'Contracts' }, { id: 'ag2', name: 'Tax' }];

    it('shows every chat, private and in a project, with the pinned ones under Pinned', () => {
        renderSidebar({ allAgentConversations: convs, agents });
        expect(within(screen.getByTestId('sidebar-pinned')).getByText('Lunch plan')).toBeTruthy();
        const recent = screen.getByTestId('sidebar-recent-chats');
        for (const title of ['Contract review', 'Tax question']) expect(within(recent).getByText(title)).toBeTruthy();
        expect(within(recent).queryByText('Lunch plan')).toBeNull();
    });

    it('does not say "No chats yet" while the lists are still being read', () => {
        const { unmount } = renderSidebar({ allAgentConversations: [], agents, chatsLoading: true });
        expect(screen.queryByText(/No chats yet/)).toBeNull();
        unmount();
        renderSidebar({ allAgentConversations: [], agents, chatsLoading: false });
        expect(screen.getByText(/No chats yet/)).toBeTruthy();
    });

    it('heads the projects in a chat\'s menu with what choosing one does', async () => {
        renderSidebar({ allAgentConversations: convs, agents, projects: [{ id: 'p2', name: 'Office move' }] as never[] });
        await userEvent.click(screen.getByTestId('conv-options-c1'));
        const heading = screen.getByText('Move to project');
        expect(heading.compareDocumentPosition(screen.getByRole('button', { name: /Office move/ })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('leaves Pinned out while nothing is pinned', () => {
        renderSidebar({ allAgentConversations: convs.filter(c => !c.pinned), agents });
        expect(screen.queryByTestId('sidebar-pinned')).toBeNull();
        expect(screen.getByTestId('sidebar-recent-chats')).toBeTruthy();
    });

    it('gives the recent chats the height that is left: they alone scroll, under date headings that stay put', () => {
        renderSidebar({ allAgentConversations: convs, agents });
        const recent = screen.getByTestId('sidebar-recent-chats');
        expect(screen.getByTestId('sidebar-history')).toHaveClass('flex-1', 'overflow-y-auto', 'overflow-x-hidden');
        // The date groups are the only headings: no "Chats" bar over them.
        const headings = within(recent).getAllByRole('heading');
        expect(headings.map((h) => h.textContent)).not.toContain('Chats');
        for (const h of headings) expect(h).toHaveClass('sticky');
        for (const still of ['sidebar-lists', 'sidebar-pinned', 'main-navigation']) expect(screen.getByTestId(still), still).not.toHaveClass('overflow-y-auto');
    });

    it('has no Chats place: the list is the history, grouped by date, older chats loading as it scrolls', () => {
        const many = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, title: `Chat ${i}`, _source: 'direct', updated_at: at(i) }));
        renderSidebar({ allAgentConversations: many, agents });
        expect(screen.queryByTestId('nav-chats')).toBeNull();
        const history = screen.getByTestId('sidebar-history');
        expect(within(history).getByRole('group', { name: 'Today' })).toBeTruthy();
        expect(within(history).getByText('Chat 39')).toBeTruthy();
        expect(within(history).queryByText('Chat 40')).toBeNull();
        Object.defineProperty(history, 'scrollHeight', { configurable: true, value: 1000 });
        Object.defineProperty(history, 'clientHeight', { configurable: true, value: 500 });
        history.scrollTop = 450;
        fireEvent.scroll(history);
        expect(within(history).getByText('Chat 59')).toBeTruthy();
    });

    it('shows no filter row; "Chats with this agent" narrows the list with a chip that clears it', async () => {
        const user = userEvent.setup();
        renderSidebar({ allAgentConversations: convs, agents });
        expect(screen.queryByTestId('chats-filter')).toBeNull();
        expect(screen.queryByTestId('sidebar-chat-filter')).toBeNull();
        act(() => { setChatListAgent('ag1'); });
        const history = screen.getByTestId('sidebar-history');
        expect(within(history).getByText('Contract review')).toBeTruthy();
        expect(within(history).queryByText('Tax question')).toBeNull();
        expect(screen.getByTestId('sidebar-chat-filter')).toHaveTextContent('Chats with');
        await user.click(screen.getByTestId('sidebar-chat-filter-clear'));
        expect(within(history).getByText('Tax question')).toBeTruthy();
        expect(screen.queryByTestId('sidebar-chat-filter')).toBeNull();
    });

    it('lights no place on a private chat page and no row twice', () => {
        renderSidebar({ allAgentConversations: convs, agents, currentPage: 'projects' });
        // The switch in the header marks the side; among the places and the chats one row is lit.
        expect(screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]:not([data-testid^="workspace-switch-"])')).toHaveLength(1);
    });

    it('opens a chat from the keyboard: the row takes the focus and Enter opens it', async () => {
        const user = userEvent.setup();
        const onSelectAllChatsConversation = vi.fn();
        renderSidebar({ allAgentConversations: convs, agents, onSelectAllChatsConversation });
        const row = screen.getByTestId('conv-row-c1');
        expect(row).toHaveAttribute('role', 'link');
        row.focus();
        await user.keyboard('{Enter}');
        expect(onSelectAllChatsConversation).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
    });

    it('gives a chat with Bee no avatar disc and shows its full title on hover; an agent chat wears its agent', () => {
        const long = 'Draft a short moving plan for our office and the archive';
        renderSidebar({ allAgentConversations: [{ id: 'd1', title: long, _source: 'direct', updated_at: at(1) }, ...convs], agents });
        const row = screen.getByTestId('conv-row-d1');
        expect(row.querySelector('img, .rounded-md')).toBeNull();
        expect(row.getAttribute('title')).toContain(long);
        expect(screen.getByTestId('conv-row-c1').querySelector('.rounded-md')).not.toBeNull();
    });

    it('keeps a per-agent choice someone made in Settings', () => {
        renderSidebar({ chatHistoryMode: 'per-agent', allAgentConversations: convs, agents });
        expect(within(screen.getByTestId('sidebar-lists')).queryByText('Tax question')).toBeNull();
    });
});

describe('Sidebar — the running line', () => {
    it('is not there while nothing runs', () => {
        renderSidebar();
        expect(screen.queryByTestId('sidebar-running')).toBeNull();
    });
});

describe('Sidebar — pinned projects and favourite agents (LOSS-AUDIT 2.3, 2.5)', () => {
    const PROJECTS = [{ id: 'p1', name: 'Kantoorverhuizing', icon: '🏢' }, { id: 'p2', name: 'Jaarplan', icon: '' }] as never[];
    const AGENTS = [{ id: 'a1', name: 'Legal reviewer' }, { id: 'a2', name: 'Tax helper' }];

    it('has no Pinned section while nothing is pinned', () => {
        renderSidebar({ projects: PROJECTS, agents: AGENTS, favorites: [] });
        expect(screen.queryByTestId('sidebar-pinned')).toBeNull();
    });

    it('lists the pinned projects and the favourite agents, one click away', async () => {
        const user = userEvent.setup();
        fetchMock.answers['/api/projects/sidebar-pins'] = { projectIds: ['p2'] };
        const onOpenProject = vi.fn();
        const onSelectAgent = vi.fn();
        renderSidebar({ projects: PROJECTS, agents: AGENTS, favorites: ['a2'], onOpenProject, onSelectAgent });
        const pinned = await screen.findByTestId('sidebar-pinned');
        await waitFor(() => expect(within(pinned).getByText('Jaarplan')).toBeTruthy());
        expect(within(pinned).queryByText('Kantoorverhuizing')).toBeNull();
        expect(within(pinned).getByText('Tax helper')).toBeTruthy();
        await user.click(within(pinned).getByRole('button', { name: /Jaarplan/ }));
        expect(onOpenProject).toHaveBeenCalledWith(PROJECTS[1]);
        await user.click(within(pinned).getByRole('button', { name: /^.?Tax helper\s*, Agent$/ }));
        expect(onSelectAgent).toHaveBeenCalledWith(AGENTS[1]);
    });

    it('takes a favourite agent out from its row', async () => {
        const user = userEvent.setup();
        const onToggleFavorite = vi.fn();
        renderSidebar({ agents: AGENTS, favorites: ['a1'], onToggleFavorite });
        // The row's own menu; the translation stub leaves {name} in place.
        await user.click(within(screen.getByTestId('own-menu-agent-a1')).getByRole('button'));
        await user.click(screen.getByRole('menuitem', { name: /from favourite agents/ }));
        expect(onToggleFavorite).toHaveBeenCalledWith('a1');
    });

    it('reads no pins where Projects is not a place', () => {
        licenseMock.hasFeature = (f) => f !== 'projects';
        fetchMock.answers['/api/projects/sidebar-pins'] = { projectIds: ['p1'] };
        renderSidebar({ projects: PROJECTS, agents: AGENTS, favorites: [] });
        expect(screen.queryByTestId('sidebar-pinned')).toBeNull();
    });
});
