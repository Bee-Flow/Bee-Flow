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

const { licenseMock, storeMock, fetchMock, appsMock } = vi.hoisted(() => ({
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
    useEntitlements: () => ({ can: () => true, lockReason: () => null, loading: false, error: null }),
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

/** Opens the Toolbox panel from the keyboard (a hover-then-click would open and close it again). */
const openToolboxPanel = async (user: ReturnType<typeof userEvent.setup>) => {
    screen.getByTestId('nav-toolbox').focus();
    await user.keyboard('{Enter}');
};

beforeEach(() => {
    cleanup();
    // Without the webpages licence: someone who may make webpages gets the Toolbox row for that alone.
    licenseMock.hasFeature = (f) => f !== 'webpages';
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

    it('collapsing and expanding the sidebar leaves no panel open', async () => {
        const user = userEvent.setup();
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        const { rerenderWith } = renderSidebar();
        await screen.findByTestId('nav-toolbox');
        await openToolboxPanel(user);
        expect(screen.getByTestId('flyout-toolbox')).toBeTruthy();
        rerenderWith({ isOpen: false });
        rerenderWith({ isOpen: true });
        expect(screen.queryByTestId('flyout-toolbox')).toBeNull();
    });

    it('going to another page closes an open panel', async () => {
        const user = userEvent.setup();
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        const { rerenderWith } = renderSidebar();
        await screen.findByTestId('nav-toolbox');
        await openToolboxPanel(user);
        expect(screen.getByTestId('flyout-toolbox')).toBeTruthy();
        rerenderWith({ currentPage: 'documents' });
        expect(screen.queryByTestId('flyout-toolbox')).toBeNull();
    });

    it('a press in the page closes a panel opened from the keyboard', async () => {
        const user = userEvent.setup();
        appsMock.apps = [{ id: 'a1', name: 'Quote intake', isPublished: true }];
        renderSidebar();
        await screen.findByTestId('nav-toolbox');
        await openToolboxPanel(user);
        const panel = screen.getByTestId('flyout-toolbox');
        fireEvent.pointerDown(within(panel).getAllByRole('button')[0]);
        expect(screen.getByTestId('flyout-toolbox')).toBeTruthy();
        fireEvent.pointerDown(document.body);
        expect(screen.queryByTestId('flyout-toolbox')).toBeNull();
    });
});

// Tom, 2026-11-29: Agents, Cowork, Documents, Meetings, Projects.
const PLACES = ['agents', 'cowork', 'documents', 'meetings', 'projects'];

describe('Sidebar — one shell: New chat, Search, the places', () => {
    const navRows = () => [...screen.getByTestId('main-navigation').querySelectorAll('[data-testid^="nav-"]')].map(el => el.getAttribute('data-testid'));

    it('has the five places as its only rows, even for someone with every right; nothing of it scrolls', () => {
        renderSidebar({ chatHistoryMode: 'all-chats', allAgentConversations: [] });
        const lists = screen.getByTestId('sidebar-lists');
        expect(navRows()).toEqual(PLACES.map(k => `nav-${k}`));
        for (const gone of ['approvals', 'forms']) expect(screen.queryByTestId(`nav-${gone}`), gone).toBeNull();
        for (const key of PLACES) expect(lists.contains(screen.getByTestId(`nav-${key}`)), key).toBe(false);
        expect(lists.contains(screen.getByTestId('sidebar-recent-chats'))).toBe(true);
    });

    it('adds one Toolbox row, after the places, for someone who has an app or a form to open', () => {
        storeMock.data.sidebar_has_apps = '1';
        storeMock.data.sidebar_has_forms = '1';
        renderSidebar();
        expect(navRows()).toEqual([...PLACES, 'toolbox'].map(k => `nav-${k}`));
    });

    it('keeps Studio out of the places and the footer: the switch at the top goes there', () => {
        renderSidebar();
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        const top = screen.getByTestId('workspace-switch');
        expect(within(top).getByRole('button', { name: 'Studio' })).toHaveAttribute('aria-pressed', 'false');
        expect(within(top).getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-pressed', 'true');
        // The side you are on shows its icon, the other side its name.
        expect(within(top).getByRole('button', { name: 'Chat' }).querySelector('svg')).toBeTruthy();
        expect(within(top).getByRole('button', { name: 'Studio' })).toHaveTextContent('Studio');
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
        await user.click(screen.getByTestId('sidebar-search'));
        expect(onOpenSearch).toHaveBeenCalled();
    });

    it('collapsed, is a 56 px rail with New chat, Search, the places, the bell and the account, each named', () => {
        renderSidebar({ isOpen: false });
        expect(screen.getByTestId('sidebar')).toHaveClass('w-14');
        for (const key of PLACES) expect(screen.getByTestId(`nav-${key}`).getAttribute('aria-label'), key).toBeTruthy();
        expect(screen.getByTestId('sidebar-new-chat').getAttribute('aria-label')).toBe('New chat');
        expect(screen.getByTestId('sidebar-search').getAttribute('aria-label')).toMatch(/^Search/);
        expect(screen.getByTestId('bell')).toBeTruthy();
        expect(screen.getByTestId('sidebar-profile')).toBeTruthy();
    });

    it('collapsed, offers an expand control in the collapse control\'s place and names every icon in a tooltip', async () => {
        const toggleSidebar = vi.fn();
        renderSidebar({ isOpen: false, toggleSidebar });
        await userEvent.click(screen.getByTestId('expand-sidebar-control'));
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
        for (const key of PLACES) {
            const row = screen.getByTestId(`nav-${key}`);
            expect(within(row).getByTestId('rail-tooltip').textContent, key).toBe(row.getAttribute('aria-label'));
        }
        expect(within(screen.getByTestId('sidebar-new-chat')).getByTestId('rail-tooltip').textContent).toBe('New chat');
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

describe('Sidebar — the bell on every rail', () => {
    it('the Studio rail carries the bell', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents' } });
        const rail = screen.getByTestId('studio-rail');
        expect(within(rail).getByTestId('bell')).toBeTruthy();
    });
});

describe('Sidebar — Meetings is a row of its own', () => {
    it('sits between Documents and Projects and opens /app/meetings', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        const rows = [...screen.getByTestId('main-navigation').querySelectorAll('[data-testid^="nav-"]')].map(el => el.getAttribute('data-testid'));
        expect(rows.indexOf('nav-meetings')).toBe(rows.indexOf('nav-documents') + 1);
        expect(rows.indexOf('nav-projects')).toBe(rows.indexOf('nav-meetings') + 1);
        await user.click(screen.getByTestId('nav-meetings'));
        expect(onNavigate).toHaveBeenCalledWith('meetings');
    });

    it('is lit on the Meetings page', () => {
        renderSidebar({ currentPage: 'meetings' });
        expect(screen.getByTestId('nav-meetings').getAttribute('aria-current')).toBe('page');
        expect(screen.getByTestId('nav-projects').getAttribute('aria-current')).toBeNull();
    });

    it('is not offered without the meeting notes licence', () => {
        licenseMock.hasFeature = (f) => f !== 'meeting_notes';
        renderSidebar();
        expect(screen.queryByTestId('nav-meetings')).toBeNull();
    });

    it('a member who only takes meeting notes gets Meetings and no Studio', () => {
        const perms = ['use_meeting_notes', 'use_datatables'];
        renderSidebar({
            user: { id: 'm1', orgRole: 'member', permissions: perms, canUseFeature: { meeting_notes: true, automations: true } },
            hasPermission: (p: string) => perms.includes(p),
        });
        expect(screen.getByTestId('nav-meetings')).toBeTruthy();
        expect(screen.queryByTestId('workspace-switch')).toBeNull();
        expect(document.querySelector('[data-tour="nav-studio"]')).toBeNull();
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

    it('leaves Pinned out while nothing is pinned', () => {
        renderSidebar({ allAgentConversations: convs.filter(c => !c.pinned), agents });
        expect(screen.queryByTestId('sidebar-pinned')).toBeNull();
        expect(screen.getByTestId('sidebar-recent-chats')).toBeTruthy();
    });

    it('gives the recent chats the height that is left: they alone scroll, under a heading that stays put', () => {
        renderSidebar({ allAgentConversations: convs, agents });
        const recent = screen.getByTestId('sidebar-recent-chats');
        expect(screen.getByTestId('sidebar-history')).toHaveClass('flex-1', 'overflow-y-auto', 'overflow-x-hidden');
        expect(within(recent).getByRole('heading', { name: 'Chats' })).toHaveClass('sticky');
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
        expect(screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]')).toHaveLength(1);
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
        await user.click(within(pinned).getByRole('button', { name: /^.?Tax helper$/ }));
        expect(onSelectAgent).toHaveBeenCalledWith(AGENTS[1]);
    });

    it('takes a favourite agent out from its row', async () => {
        const user = userEvent.setup();
        const onToggleFavorite = vi.fn();
        renderSidebar({ agents: AGENTS, favorites: ['a1'], onToggleFavorite });
        // The translation stub leaves {name} in place.
        await user.click(screen.getByRole('button', { name: /from favourite agents/ }));
        expect(onToggleFavorite).toHaveBeenCalledWith('a1');
    });

    it('reads no pins where Projects is not a place', () => {
        licenseMock.hasFeature = (f) => f !== 'projects';
        fetchMock.answers['/api/projects/sidebar-pins'] = { projectIds: ['p1'] };
        renderSidebar({ projects: PROJECTS, agents: AGENTS, favorites: [] });
        expect(screen.queryByTestId('sidebar-pinned')).toBeNull();
    });

    it('shows them as icons with a name on the collapsed rail', async () => {
        fetchMock.answers['/api/projects/sidebar-pins'] = { projectIds: ['p1'] };
        renderSidebar({ isOpen: false, projects: PROJECTS, agents: AGENTS, favorites: ['a1'] });
        expect(await screen.findByRole('button', { name: 'Kantoorverhuizing' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Legal reviewer' })).toBeTruthy();
    });
});
