// The page frame of every admin page: the kit's PageHeader (the one h1), the
// page's tabs when there are more than one, the current tab's description as one
// muted line, and the three widths.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import AdminPage from './AdminPage';
import { AdminPageChromeProvider, type AdminPageChrome } from './adminPageChrome';

const TABS = [
    { id: 'people', label: 'Users', icon: Users },
    { id: 'people/groups', label: 'Groups', icon: Users },
];

function inChrome(chrome: Partial<AdminPageChrome>, page: ReactNode) {
    const value: AdminPageChrome = { tabs: [], activeTab: '', onSelectTab: vi.fn(), ...chrome };
    return render(<AdminPageChromeProvider value={value}>{page}</AdminPageChromeProvider>);
}

describe('AdminPage: the header', () => {
    it('titles the page once, with the scope in the home slot and the description under the header', () => {
        inChrome({ home: <span data-testid="the-scope">Whole server</span> }, (
            <AdminPage title="Modules" description="Optional modules for this server.">
                <h2>A section inside</h2>
            </AdminPage>
        ));
        const header = screen.getByTestId('admin-page-header');
        expect(within(header).getByRole('heading', { level: 1, name: 'Modules' })).toBeInTheDocument();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(within(header).getByTestId('the-scope')).toBeInTheDocument();
        expect(header).not.toHaveTextContent('Optional modules for this server.');
        expect(screen.getByTestId('admin-page-description')).toHaveTextContent('Optional modules for this server.');
    });

    it('draws the page\'s tabs when it has more than one, the current one chosen, and goes to a tab\'s address', async () => {
        const user = userEvent.setup();
        const onSelectTab = vi.fn();
        inChrome({ tabs: TABS, activeTab: 'people/groups', onSelectTab }, <AdminPage title="People" width="fill"><div>list</div></AdminPage>);
        const tabs = within(screen.getByTestId('admin-page-tabs'));
        expect(tabs.getByRole('tab', { name: 'Groups' })).toHaveAttribute('aria-selected', 'true');
        await user.click(tabs.getByRole('tab', { name: 'Users' }));
        expect(onSelectTab).toHaveBeenCalledWith('people');
        expect(screen.getByRole('tabpanel')).toHaveTextContent('list');
    });

    it('draws no tab row for a page of one tab, nor outside the dashboard', () => {
        const { unmount } = inChrome({ tabs: TABS.slice(0, 1), activeTab: 'people' }, <AdminPage title="People"><div /></AdminPage>);
        expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
        unmount();
        render(<AdminPage title="People"><div /></AdminPage>);
        expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'People' })).toBeInTheDocument();
    });

    it('draws no header without a title (a host outside the dashboard)', () => {
        render(<AdminPage><p>body</p></AdminPage>);
        expect(screen.queryByTestId('admin-page-header')).not.toBeInTheDocument();
        expect(screen.queryByTestId('admin-page-description')).not.toBeInTheDocument();
    });
});

describe('AdminPage: the widths', () => {
    const contentBox = () => screen.getByTestId('admin-page-content').parentElement;

    it('settings: a form in the page column, at most 960 px wide', () => {
        render(<AdminPage title="Sign-in & SSO" width="settings"><div /></AdminPage>);
        expect(screen.getByTestId('admin-page-header').closest('[data-admin-page-width]')).toHaveAttribute('data-admin-page-width', 'settings');
        expect(contentBox()).toHaveClass('max-w-[960px]');
    });

    it('wide: the full width of the pane, in the same column as the header', () => {
        render(<AdminPage title="Modules" width="wide"><div /></AdminPage>);
        expect(contentBox()).not.toHaveClass('max-w-[960px]');
        expect(contentBox()?.parentElement?.className).toContain('mx-auto');
    });

    it('fill: the panel fills the pane under the header; inset, by the page column\'s sides', () => {
        const { unmount } = render(<AdminPage title="Languages" width="fill" inset><div data-testid="tool" /></AdminPage>);
        const page = screen.getByTestId('tool').closest('[data-admin-page-width]');
        expect(page).toHaveAttribute('data-admin-page-width', 'fill');
        expect(page).toHaveAttribute('data-admin-page-inset', 'true');
        expect(screen.getByTestId('tool').parentElement).toHaveClass('inset-x-4');
        unmount();
        render(<AdminPage title="People" width="fill"><div data-testid="tool" /></AdminPage>);
        expect(screen.getByTestId('tool').parentElement).toHaveClass('inset-0');
    });
});
