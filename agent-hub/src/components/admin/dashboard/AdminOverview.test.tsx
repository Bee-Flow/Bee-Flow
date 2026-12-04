// The admin overview: the menu's pages as tiles under their groups, a filter,
// and both sides under their own headings for a platform admin.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Building2, Package, Users } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import AdminOverview from './AdminOverview';
import type { AdminMenuSide } from './adminPages';

const ORG_SIDE: AdminMenuSide = {
    id: 'org',
    groups: [{
        id: 'organisation', label: 'Workspace', pages: [
            {
                id: 'organisation', label: 'Organisation', description: 'Details, plan and seats.', icon: Building2, side: 'org', group: 'organisation',
                tabs: [{ id: 'organisation/info', label: 'Organisation info', icon: Building2 }, { id: 'organisation/license', label: 'Licence & usage', icon: Building2 }],
            },
            { id: 'people', label: 'People', description: 'Members and groups.', icon: Users, side: 'org', group: 'organisation', tabs: [{ id: 'people', label: 'Users', icon: Users }, { id: 'people/invitations', label: 'Invitations', icon: Users }] },
        ],
    }],
};
const SERVER_SIDE: AdminMenuSide = {
    id: 'instance',
    groups: [{ id: 'platform', label: 'Platform', pages: [{ id: 'modules', label: 'Modules', description: 'Optional modules.', icon: Package, side: 'instance', group: 'platform', tabs: [{ id: 'modules', label: 'Modules', icon: Package }] }] }],
};

const tiles = () => within(screen.getByTestId('admin-overview')).queryAllByRole('link').map(a => a.textContent);

describe('AdminOverview', () => {
    it('shows every page as a tile with its line, under its group, each linking to the page', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        render(<AdminOverview sides={[ORG_SIDE]} isPlatformAdmin={false} onSelect={onSelect} />);
        expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
        const group = within(screen.getByRole('region', { name: 'Workspace' }));
        expect(screen.getByRole('heading', { level: 2, name: 'Workspace' })).toBeInTheDocument();
        const tile = group.getByRole('link', { name: /Organisation/ });
        expect(tile).toHaveTextContent('Details, plan and seats.');
        expect(tile).toHaveAttribute('href', '/admin/organisation/info');
        await user.click(tile);
        expect(onSelect).toHaveBeenCalledWith('organisation/info');
    });

    it('gives a platform admin both sides, each under its own heading', () => {
        render(<AdminOverview sides={[ORG_SIDE, SERVER_SIDE]} isPlatformAdmin onSelect={vi.fn()} />);
        expect(screen.getByRole('heading', { level: 2, name: 'Organisation' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Server' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 3, name: 'Platform' })).toBeInTheDocument();
        expect(within(screen.getByTestId('admin-overview-side-instance')).getByTestId('admin-tile-modules')).toBeInTheDocument();
    });

    it('filters on the name, the line and the tabs, and says when nothing matches', async () => {
        const user = userEvent.setup();
        render(<AdminOverview sides={[ORG_SIDE, SERVER_SIDE]} isPlatformAdmin onSelect={vi.fn()} />);
        const filter = screen.getByRole('searchbox', { name: 'Filter pages' });
        await user.type(filter, 'invitations');
        expect(tiles()).toEqual(['PeopleMembers and groups.']);
        expect(screen.queryByRole('heading', { name: 'Server' })).not.toBeInTheDocument();
        await user.clear(filter);
        await user.type(filter, 'optional');
        expect(tiles()).toEqual(['ModulesOptional modules.']);
        await user.clear(filter);
        await user.type(filter, 'zzz');
        expect(tiles()).toEqual([]);
        expect(screen.getByTestId('admin-overview-none')).toHaveTextContent('No page matches "zzz".');
    });
});
