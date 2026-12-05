// The admin menu's content: the side switch of a platform admin, the
// organisation's name for anyone else, the overview row, and the pages as links.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Activity, Building2, Globe, Package, Users } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import AdminMenu, { type AdminMenuProps } from './AdminMenu';
import type { AdminMenuSide } from './adminPages';

const SIDES: AdminMenuSide[] = [
    {
        id: 'org',
        groups: [{
            id: 'organisation', label: 'Workspace', pages: [
                { id: 'organisation', label: 'Organisation', icon: Building2, side: 'org', group: 'organisation', tabs: [{ id: 'organisation/info', label: 'Organisation info', icon: Building2 }, { id: 'organisation/license', label: 'Licence & usage', icon: Building2 }] },
                { id: 'people', label: 'People', icon: Users, side: 'org', group: 'organisation', tabs: [{ id: 'people', label: 'Users', icon: Users }] },
                { id: 'monitoring', label: 'Usage & monitoring', icon: Activity, side: 'org', group: 'organisation', tabs: [{ id: 'monitoring/overview', label: 'Overview', icon: Activity }] },
            ],
        }],
    },
    {
        id: 'instance',
        groups: [
            { id: 'platform', label: 'Platform', pages: [{ id: 'modules', label: 'Modules', icon: Package, side: 'instance', group: 'platform', tabs: [{ id: 'modules', label: 'Modules', icon: Package }] }] },
            { id: 'website', label: 'Website', pages: [{ id: 'product-website', label: 'Product Website', icon: Globe, side: 'instance', group: 'website', tabs: [{ id: 'product-website', label: 'Product Website', icon: Globe, escapesChrome: true }] }] },
        ],
    },
];

function renderMenu(over: Partial<AdminMenuProps> = {}) {
    const onSelect = vi.fn();
    const props: AdminMenuProps = { sides: SIDES, activePageId: 'people', currentSide: 'org', isPlatformAdmin: true, orgName: null, onSelect, ...over };
    const view = render(<AdminMenu {...props} />);
    return { onSelect, rerender: (next: Partial<AdminMenuProps>) => view.rerender(<AdminMenu {...props} {...next} />) };
}

const menu = () => within(screen.getByRole('navigation', { name: 'Admin Dashboard' }));
const linkNames = () => menu().getAllByRole('link').map(a => a.textContent?.trim());

describe('AdminMenu: the side switch', () => {
    it('opens on the side of the page on screen, and switches the list without navigating', async () => {
        const user = userEvent.setup();
        const { onSelect } = renderMenu();
        expect(menu().getByRole('radio', { name: 'Organisation' })).toHaveAttribute('aria-checked', 'true');
        expect(linkNames()).toEqual(['Overview', 'Organisation', 'People', 'Usage & monitoring']);
        await user.click(menu().getByRole('radio', { name: 'Server' }));
        expect(linkNames()).toEqual(['Overview', 'Modules', 'Product Website']);
        // The builder leaves the dashboard chrome: its row says so.
        expect(menu().getByRole('link', { name: 'Product Website Opens full screen' })).toHaveAttribute('href', '/admin/product-website');
        expect(onSelect).not.toHaveBeenCalled();
        expect(menu().getByText('Platform')).toBeInTheDocument();
    });

    it('follows the page on screen when it moves to the other side', () => {
        const { rerender } = renderMenu();
        rerender({ activePageId: 'modules', currentSide: 'instance' });
        expect(menu().getByRole('radio', { name: 'Server' })).toHaveAttribute('aria-checked', 'true');
        expect(menu().getByRole('link', { name: 'Modules' })).toHaveAttribute('aria-current', 'page');
    });

    it('gives anyone but a platform admin the organisation\'s name instead of a switch, and only that side', () => {
        renderMenu({ isPlatformAdmin: false, orgName: 'Org A', sides: SIDES.slice(0, 1) });
        expect(menu().queryByRole('radiogroup')).not.toBeInTheDocument();
        expect(screen.getByTestId('admin-menu-org-name')).toHaveTextContent('Org A');
        expect(linkNames()).toEqual(['Overview', 'Organisation', 'People', 'Usage & monitoring']);
    });
});

describe('AdminMenu: the rows', () => {
    it('marks the page on screen with a fill only, and the overview while it is open', () => {
        const { rerender } = renderMenu();
        const people = menu().getByRole('link', { name: 'People' });
        expect(people).toHaveAttribute('aria-current', 'page');
        expect(people.className).toContain('--ui-bg-selected');
        expect(people.className).not.toMatch(/shadow|font-semibold|font-bold/);
        rerender({ overviewActive: true, activePageId: null });
        expect(menu().getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
        expect(menu().getByRole('link', { name: 'People' })).not.toHaveAttribute('aria-current');
    });

    it('links a page to its first tab, and names each group in sentence case', async () => {
        const user = userEvent.setup();
        const { onSelect } = renderMenu();
        const organisation = menu().getByRole('link', { name: 'Organisation' });
        expect(organisation).toHaveAttribute('href', '/admin/organisation/info');
        expect(organisation).toHaveAttribute('data-testid', 'admin-rail-organisation');
        expect(menu().getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/admin');
        await user.click(organisation);
        expect(onSelect).toHaveBeenCalledWith('organisation/info');
        await user.click(menu().getByRole('link', { name: 'Overview' }));
        expect(onSelect).toHaveBeenLastCalledWith('');
        expect(menu().getByRole('list', { name: 'Workspace' })).toBeInTheDocument();
    });
});

describe('AdminMenu: on the rail of the shut menu', () => {
    it('is the pages of the side on screen as icons that say their name, without the switch', async () => {
        const user = userEvent.setup();
        const { onSelect } = renderMenu({ compact: true });
        expect(screen.getByTestId('admin-menu')).toHaveAttribute('data-compact', 'true');
        expect(menu().getAllByRole('link').map(a => a.getAttribute('aria-label'))).toEqual(['Overview', 'Organisation', 'People', 'Usage & monitoring']);
        expect(menu().queryByRole('radio')).toBeNull();
        const people = menu().getByRole('link', { name: 'People' });
        expect(people).toHaveAttribute('aria-current', 'page');
        expect(people.querySelector('svg')).not.toBeNull();
        // The group is still named for a screen reader.
        expect(menu().getByRole('list', { name: 'Workspace' })).toBeInTheDocument();
        await user.click(menu().getByRole('link', { name: 'Organisation' }));
        expect(onSelect).toHaveBeenCalledWith('organisation/info');
    });

    it('shows the server\'s pages while one of them is on screen', () => {
        renderMenu({ compact: true, activePageId: 'modules', currentSide: 'instance' });
        expect(menu().getAllByRole('link').map(a => a.getAttribute('aria-label'))).toEqual(['Overview', 'Modules', 'Product Website']);
    });
});
