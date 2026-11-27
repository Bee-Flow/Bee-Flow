import { render as rtlRender, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ComponentProps } from 'react';

// The shell around the nav rows: how menus close, what stays pinned, what the
// collapsed rail offers and which rows a member gets. Licence, entitlements and
// polls are stubbed the way Sidebar.studioNav.test.jsx stubs them.

const { licenseMock, storeMock } = vi.hoisted(() => ({
    licenseMock: { hasFeature: (_f: string) => true },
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

beforeEach(() => {
    cleanup();
    licenseMock.hasFeature = () => true;
    storeMock.data = {};
});

describe('Sidebar — menus close like menus', () => {
    it('Escape closes the profile menu', () => {
        renderSidebar();
        fireEvent.click(screen.getByTestId('sidebar-profile'));
        expect(screen.getByTestId('profile-menu')).toBeTruthy();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('profile-menu')).toBeNull();
    });

    it('collapsing and expanding the sidebar leaves no panel open', () => {
        const { rerenderWith } = renderSidebar();
        fireEvent.click(screen.getByTestId('nav-studio'));
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        rerenderWith({ isOpen: false });
        rerenderWith({ isOpen: true });
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
    });

    it('going to another page closes an open panel', () => {
        const { rerenderWith } = renderSidebar();
        fireEvent.click(screen.getByTestId('nav-studio'));
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        rerenderWith({ currentPage: 'documents' });
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
    });

    it('a press in the page closes a panel opened from the keyboard', () => {
        renderSidebar();
        fireEvent.click(screen.getByTestId('nav-studio'));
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
});

describe('Sidebar — the bell on every rail', () => {
    it('the Studio rail carries the bell', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents' } });
        const rail = screen.getByTestId('studio-rail');
        expect(within(rail).getByTestId('bell')).toBeTruthy();
    });
});
