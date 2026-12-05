// Admin as a side of the one shell (admin redesign, contract 2.1): who gets the Admin half of the switch, the panel an
// admin page shows (the box of the Chat and Studio panels, the menu put in its slot by the dashboard, a skeleton until
// then), and the way back. The dashboard's own side of the slot is in pages/AdminDashboard.test.tsx.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Sidebar from './Sidebar';
import { AdminMenuPortal, AdminMenuSlotProvider } from './sidebar/AdminMenuSlot';
import { queryWrapper } from '../../test/queryWrapper';
import LicenseContext from '@/components/licensing/LicenseContext';

// No module is replaced: the texts are the English defaults (no provider), and the real bell reads its
// notifications through the fetch stubbed below.

const PLATFORM_ADMIN = { id: 'u1', isAdmin: true, role: 'admin', permissions: ['all'] };
/** Opens People (admin_security) and builds nothing. */
const SECURITY_ADMIN = { id: 'u2', isAdmin: false, role: 'user', permissions: ['admin_security'] };
const MEMBER = { id: 'u3', isAdmin: false, role: 'user', permissions: [] };

type Props = Partial<ComponentProps<typeof Sidebar>>;

/** Stands in for the dashboard: what it puts in the sidebar's slot. */
function DashboardMenu() {
    return <AdminMenuPortal>{(afterSelect, compact) => <nav aria-label="Admin Dashboard" data-compact={compact}><button type="button" onClick={afterSelect}>People</button></nav>}</AdminMenuPortal>;
}

function renderSidebar(props: Props = {}, { dashboard = false, afterSelect = vi.fn() } = {}) {
    const onNavigate = vi.fn();
    const all = { isOpen: true, toggleSidebar: () => {}, user: PLATFORM_ADMIN, hasPermission: () => true, onNavigate, currentPage: 'agents', onOpenSearch: vi.fn(), ...props } as ComponentProps<typeof Sidebar>;
    const tree = (withDashboard: boolean) => (
        <AdminMenuSlotProvider afterSelect={afterSelect}>
            <Sidebar {...all} />
            {withDashboard && <DashboardMenu />}
        </AdminMenuSlotProvider>
    );
    const view = render(tree(dashboard), { wrapper: queryWrapper() });
    return { onNavigate, afterSelect, onOpenSearch: all.onOpenSearch, mountDashboard: () => view.rerender(tree(true)) };
}

const halves = () => within(screen.getByTestId('workspace-switch')).getAllByRole('button').map(b => b.textContent);

beforeEach(() => {
    window.sessionStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));
});

describe('the switch: who gets the Admin half', () => {
    it('gives someone who builds and may open the dashboard three halves, Admin last, as one named switch', () => {
        renderSidebar();
        expect(halves()).toEqual(['Chat', 'Studio', 'Admin']);
        expect(screen.getByRole('group', { name: 'Chat, Studio and Admin' })).toBe(screen.getByTestId('workspace-switch'));
        // Three halves in the 260 px header: 13 px text, a small padding, nothing cut off by a smaller font.
        expect(screen.getByTestId('workspace-switch-admin')).toHaveClass('px-2', 'text-[length:var(--ui-text-sm)]');
    });

    it('gives an organisation admin who does not build Chat and Admin', () => {
        renderSidebar({ user: SECURITY_ADMIN, hasPermission: (perm: string) => perm === 'admin_security' });
        expect(halves()).toEqual(['Chat', 'Admin']);
        expect(screen.getByRole('group', { name: 'Chat and Admin' })).toBeInTheDocument();
    });

    it('gives a member no Admin half', () => {
        renderSidebar({ user: MEMBER, hasPermission: () => false });
        expect(screen.queryByTestId('workspace-switch-admin')).toBeNull();
    });

    // The organisation's Agents page left the dashboard (Studio builds agents): a person whose only admin permission
    // was that page's gets no Admin side without pages, on Enterprise too, where the page used to open for them.
    it('gives no Admin half to someone whose only admin permission was the agents page, on Enterprise', () => {
        const enterprise = { tier: 'enterprise', deploymentMode: 'cloud', serverOverride: false, loading: false, error: null, hasTier: () => true, hasFeature: () => true } as unknown as ComponentProps<typeof LicenseContext.Provider>['value'];
        const sideFor = (user: { id: string; isAdmin: boolean; role: string; permissions: string[] }) => {
            const all = { isOpen: true, toggleSidebar: () => {}, user, hasPermission: (perm: string) => user.permissions.includes(perm), onNavigate: vi.fn(), currentPage: 'agents', onOpenSearch: vi.fn() } as unknown as ComponentProps<typeof Sidebar>;
            const view = render(<LicenseContext.Provider value={enterprise}><AdminMenuSlotProvider afterSelect={vi.fn()}><Sidebar {...all} /></AdminMenuSlotProvider></LicenseContext.Provider>, { wrapper: queryWrapper() });
            const shown = !!screen.queryByTestId('workspace-switch-admin');
            view.unmount();
            return shown;
        };
        expect(sideFor({ ...MEMBER, id: 'u4', permissions: ['admin_agents_chat'] })).toBe(false);
        expect(sideFor({ ...MEMBER, id: 'u5', permissions: ['admin_agents', 'admin_agents_chat', 'admin_agents_system'] })).toBe(false);
        // The same licence still gives the Admin half to an organisation admin.
        expect(sideFor({ ...MEMBER, id: 'u6', permissions: ['admin_security'] })).toBe(true);
    });

    it('offers no Admin half on a phone, nor in Simple Mode, the way the search leaves the admin pages out there', () => {
        renderSidebar({ isMobile: true });
        expect(screen.queryByTestId('workspace-switch-admin')).toBeNull();
        renderSidebar({ user: { ...PLATFORM_ADMIN, id: 'u9', simpleMode: true } as never });
        expect(screen.queryByTestId('workspace-switch-admin')).toBeNull();
    });

    it('opens the dashboard from the Admin half, and the Chat half is the way back', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderSidebar();
        await user.click(screen.getByTestId('workspace-switch-admin'));
        expect(onNavigate).toHaveBeenCalledWith('admin');
    });
});

describe('the panel on an admin page', () => {
    it('lights the Admin half and draws the box of the Chat and Studio panels: header, Search, the account and the bell', () => {
        renderSidebar({ currentPage: 'admin' });
        const panel = screen.getByTestId('admin-rail');
        expect(screen.queryByTestId('sidebar')).toBeNull();
        expect(panel).toHaveClass('w-[260px]', 'max-w-[75vw]', 'border-r', 'bg-[var(--ui-bg-app)]');
        const header = within(panel).getByTestId('sidebar-panel-title').parentElement!;
        expect([...header.children].map(el => el.getAttribute('data-testid'))).toEqual(['toggle-sidebar', 'sidebar-panel-title', 'workspace-switch']);
        expect(within(panel).getByTestId('sidebar-panel-title')).toHaveTextContent('Admin');
        expect(screen.getByTestId('workspace-switch-admin')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('workspace-switch-chats')).not.toHaveAttribute('aria-current');
        // Search as a row, as in Studio; no New chat on this side.
        expect(within(panel).getByTestId('sidebar-search')).toBeInTheDocument();
        expect(within(panel).queryByTestId('sidebar-new-chat')).toBeNull();
        expect(within(panel).getByTestId('sidebar-profile')).toBeInTheDocument();
        expect(within(panel).getByTestId('sidebar-notifications')).toBeInTheDocument();
    });

    it('shows a skeleton of rows until the dashboard puts its menu in the slot, then the menu alone', () => {
        const { mountDashboard } = renderSidebar({ currentPage: 'admin' });
        const panel = within(screen.getByTestId('admin-rail'));
        expect(panel.getByRole('status')).toBeInTheDocument();
        expect(panel.queryByRole('navigation', { name: 'Admin Dashboard' })).toBeNull();
        mountDashboard();
        expect(within(panel.getByTestId('admin-menu-slot')).getByRole('navigation', { name: 'Admin Dashboard' })).toBeInTheDocument();
        expect(panel.queryByRole('status')).toBeNull();
    });

    it('closes the drawer after a row of the menu, through the hub', async () => {
        const user = userEvent.setup();
        const { afterSelect } = renderSidebar({ currentPage: 'admin' }, { dashboard: true });
        await user.click(within(screen.getByTestId('admin-rail')).getByRole('button', { name: 'People' }));
        expect(afterSelect).toHaveBeenCalled();
    });

    it('goes back to Chat from the switch', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderSidebar({ currentPage: 'admin' });
        await user.click(screen.getByTestId('workspace-switch-chats'));
        expect(onNavigate).toHaveBeenCalledWith('agents');
    });

    it('opens the one search from its Search row', async () => {
        const user = userEvent.setup();
        const { onOpenSearch } = renderSidebar({ currentPage: 'admin' });
        await user.click(screen.getByTestId('sidebar-search'));
        expect(onOpenSearch).toHaveBeenCalled();
    });

    it('collapsed, leaves a rail with the switch (Admin lit), Search, and the admin menu as icons: the dashboard draws it compact in the rail\'s slot', () => {
        renderSidebar({ currentPage: 'admin', isOpen: false }, { dashboard: true });
        const rail = within(screen.getByTestId('shell-rail'));
        expect(rail.getByTestId('workspace-switch')).toHaveAttribute('data-layout', 'rail');
        expect(rail.getByTestId('workspace-switch-admin')).toHaveAttribute('aria-current', 'page');
        expect(rail.getByTestId('sidebar-search')).toBeInTheDocument();
        expect(rail.queryByTestId('sidebar-new-chat')).toBeNull();
        const menu = within(rail.getByTestId('shell-rail-places')).getByRole('navigation', { name: 'Admin Dashboard' });
        expect(menu).toHaveAttribute('data-compact', 'true');
        // No skeleton of rows on the rail.
        expect(rail.queryByTestId('skeleton')).toBeNull();
    });

    it('open, hands the dashboard a slot that is not compact', () => {
        renderSidebar({ currentPage: 'admin' }, { dashboard: true });
        expect(within(screen.getByTestId('admin-rail')).getByRole('navigation', { name: 'Admin Dashboard' })).toHaveAttribute('data-compact', 'false');
    });

    it('keeps the Chat panel for someone the dashboard refuses: the refusal stands beside the menu they know', () => {
        renderSidebar({ currentPage: 'admin', user: MEMBER, hasPermission: () => false }, { dashboard: true });
        expect(screen.getByTestId('sidebar')).toBeInTheDocument();
        expect(screen.queryByTestId('admin-rail')).toBeNull();
        expect(screen.queryByRole('navigation', { name: 'Admin Dashboard' })).toBeNull();
    });
});

describe('the slot on other pages', () => {
    it('is not there: a dashboard that is not on screen puts nothing anywhere', () => {
        renderSidebar({ currentPage: 'agents' }, { dashboard: true });
        expect(screen.queryByTestId('admin-rail')).toBeNull();
        expect(screen.queryByTestId('admin-menu-slot')).toBeNull();
        expect(screen.queryByRole('navigation', { name: 'Admin Dashboard' })).toBeNull();
    });
});
