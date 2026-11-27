import { render as rtlRender, screen, fireEvent, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ComponentProps } from 'react';

// The shell around the nav rows: how menus close, what stays pinned, what the
// collapsed rail offers and which rows a member gets. Licence, entitlements and
// polls are stubbed the way Sidebar.studioNav.test.jsx stubs them.

const { licenseMock, storeMock } = vi.hoisted(() => ({
    licenseMock: { hasFeature: (_f: string): boolean => true },
    storeMock: { data: {} as Record<string, string> },
}));

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../appearance/ThemeContext', () => ({ useTheme: () => ({}) }));
vi.mock('../licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (f: string) => licenseMock.hasFeature(f), deploymentMode: 'cloud' }),
}));
vi.mock('../licensing/EntitlementsContext', () => ({
    useEntitlements: () => ({ can: () => true, lockReason: () => null, loading: false, error: null }),
}));
vi.mock('../../utils/helpers', () => ({ API_BASE: '', authFetch: async () => ({ ok: false }) }));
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
    studioAppsApi: { listAccessible: async () => ({ apps: [] }), listMine: async () => ({ apps: [] }) },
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

/** Opens the Studio panel from the keyboard (a hover-then-click would open and close it again). */
const openStudioPanel = async (user: ReturnType<typeof userEvent.setup>) => {
    screen.getByTestId('nav-studio').focus();
    await user.keyboard('{Enter}');
};

beforeEach(() => {
    cleanup();
    licenseMock.hasFeature = () => true;
    storeMock.data = {};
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
        const { rerenderWith } = renderSidebar();
        await openStudioPanel(user);
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        rerenderWith({ isOpen: false });
        rerenderWith({ isOpen: true });
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
    });

    it('going to another page closes an open panel', async () => {
        const user = userEvent.setup();
        const { rerenderWith } = renderSidebar();
        await openStudioPanel(user);
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        rerenderWith({ currentPage: 'documents' });
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
    });

    it('a press in the page closes a panel opened from the keyboard', async () => {
        const user = userEvent.setup();
        renderSidebar();
        await openStudioPanel(user);
        const panel = screen.getByTestId('flyout-studio');
        fireEvent.pointerDown(within(panel).getAllByRole('button')[0]);
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        fireEvent.pointerDown(document.body);
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
    });
});

describe('Sidebar — pinned rows and the collapsed rail', () => {
    it('keeps every nav row pinned; only the lists scroll', () => {
        renderSidebar({ chatHistoryMode: 'all-chats', allAgentConversations: [] });
        const nav = screen.getByTestId('main-navigation');
        const lists = screen.getByTestId('sidebar-lists');
        for (const key of ['new-chat', 'search', 'agents', 'studio']) {
            expect(nav.contains(screen.getByTestId(`nav-${key}`)), key).toBe(true);
            expect(lists.contains(screen.getByTestId(`nav-${key}`)), key).toBe(false);
        }
        expect(lists.contains(screen.getByTestId('sidebar-chats-header'))).toBe(true);
        expect(screen.getByTestId('sidebar-chats-header').className).toMatch(/sticky/);
    });

    it('collapsed, shows the same rows as icons and the bell', () => {
        renderSidebar({ isOpen: false });
        for (const key of ['new-chat', 'search', 'agents', 'studio']) {
            const row = screen.getByTestId(`nav-${key}`);
            expect(row.getAttribute('aria-label'), key).toBeTruthy();
        }
        expect(screen.getByTestId('bell')).toBeTruthy();
    });

    it('collapsed, offers an expand control and names every icon in a tooltip', async () => {
        const toggleSidebar = vi.fn();
        renderSidebar({ isOpen: false, toggleSidebar });
        await userEvent.click(screen.getByTestId('expand-sidebar-control'));
        expect(toggleSidebar).toHaveBeenCalledTimes(1);
        for (const key of ['new-chat', 'search', 'agents']) {
            const row = screen.getByTestId(`nav-${key}`);
            expect(within(row).getByTestId('rail-tooltip').textContent, key).toBe(row.getAttribute('aria-label'));
        }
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
    it('sits under Documents and opens /app/meetings', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        const rows = [...screen.getByTestId('main-navigation').querySelectorAll('[data-testid^="nav-"]')].map(el => el.getAttribute('data-testid'));
        expect(rows.indexOf('nav-meetings')).toBe(rows.indexOf('nav-documents') + 1);
        await user.click(screen.getByTestId('nav-meetings'));
        expect(onNavigate).toHaveBeenCalledWith('meetings');
    });

    it('is lit on the Meetings page', () => {
        renderSidebar({ currentPage: 'meetings' });
        expect(screen.getByTestId('nav-meetings').getAttribute('aria-current')).toBe('page');
        expect(screen.getByTestId('nav-new-chat').getAttribute('aria-current')).toBeNull();
    });

    it('is not offered without the meeting notes licence', () => {
        licenseMock.hasFeature = (f) => f !== 'meeting_notes';
        renderSidebar();
        expect(screen.queryByTestId('nav-meetings')).toBeNull();
    });

    it('the Studio panel no longer lists Meetings or Documents', async () => {
        const user = userEvent.setup();
        renderSidebar();
        await openStudioPanel(user);
        expect(screen.queryByTestId('nav-studio-meetingNotes')).toBeNull();
        expect(screen.queryByTestId('nav-studio-documents')).toBeNull();
    });

    it('a member who only takes meeting notes gets Meetings and no Studio', () => {
        const perms = ['use_meeting_notes', 'use_datatables'];
        renderSidebar({
            user: { id: 'm1', orgRole: 'member', permissions: perms, canUseFeature: { meeting_notes: true, automations: true } },
            hasPermission: (p: string) => perms.includes(p),
        });
        expect(screen.getByTestId('nav-meetings')).toBeTruthy();
        expect(screen.queryByTestId('nav-studio')).toBeNull();
    });
});

describe('Sidebar — one chat list, with a filter for the agent on screen', () => {
    const NOW = new Date().toISOString();
    const convs = [
        { id: 'c1', title: 'Contract review', agent_id: 'ag1', agent_name: 'Contracts', updated_at: NOW },
        { id: 'c2', title: 'Lunch plan', _source: 'direct', updated_at: NOW },
        { id: 'c3', title: 'Tax question', agent_id: 'ag2', agent_name: 'Tax', updated_at: NOW },
    ];
    const agents = [{ id: 'ag1', name: 'Contracts' }, { id: 'ag2', name: 'Tax' }];

    it('shows every chat by default, without picking an agent first', () => {
        renderSidebar({ allAgentConversations: convs, agents });
        const lists = screen.getByTestId('sidebar-lists');
        for (const title of ['Contract review', 'Lunch plan', 'Tax question']) expect(within(lists).getByText(title)).toBeTruthy();
        expect(screen.queryByTestId('chats-filter')).toBeNull();
    });

    it('narrows to the agent on screen with the chip, and back', async () => {
        const user = userEvent.setup();
        renderSidebar({ allAgentConversations: convs, agents, selectedAgent: { id: 'ag1' } });
        const lists = screen.getByTestId('sidebar-lists');
        await user.click(screen.getByTestId('chats-filter-agent'));
        expect(within(lists).getByText('Contract review')).toBeTruthy();
        expect(within(lists).queryByText('Lunch plan')).toBeNull();
        expect(within(lists).queryByText('Tax question')).toBeNull();
        await user.click(screen.getByTestId('chats-filter-all'));
        expect(within(lists).getByText('Tax question')).toBeTruthy();
    });

    it('keeps a per-agent choice someone made in Settings', () => {
        renderSidebar({ chatHistoryMode: 'per-agent', allAgentConversations: convs, agents });
        expect(within(screen.getByTestId('sidebar-lists')).queryByText('Tax question')).toBeNull();
    });
});

describe('Sidebar — Favourite agents', () => {
    it('names the hearted agents for what they are', () => {
        renderSidebar({ agents: [{ id: 'ag1', name: 'Contracts' }], favorites: ['ag1'] });
        expect(screen.getByText('Favourite agents')).toBeTruthy();
        expect(screen.queryByText('My Agents')).toBeNull();
        expect(screen.getByRole('button', { name: 'Remove from favourite agents' })).toBeTruthy();
    });
});
