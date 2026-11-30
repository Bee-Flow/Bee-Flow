import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeader } from './PageHeader';
import { PhoneMenuContext, ShellSearchContext } from './shellChrome';

function viewportIs(phone: boolean) {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
        matches: phone && query === '(max-width: 767px)', media: query, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }));
}
beforeEach(() => viewportIs(true));
afterEach(() => { vi.restoreAllMocks(); });

function renderOnPhone(openMenu: () => void, openSearch: () => void, crumbs = [{ label: 'Projects', onClick: vi.fn() }]) {
    render(
        <PhoneMenuContext.Provider value={openMenu}>
            <ShellSearchContext.Provider value={openSearch}>
                <PageHeader title="Kantoorverhuizing" crumbs={crumbs} />
            </ShellSearchContext.Provider>
        </PhoneMenuContext.Provider>,
    );
    return crumbs;
}

describe('the page header on a phone is the top bar', () => {
    it('has the menu, the search and one back arrow to the nearest parent', async () => {
        const openMenu = vi.fn();
        const openSearch = vi.fn();
        const crumbs = renderOnPhone(openMenu, openSearch);
        await userEvent.click(screen.getByRole('button', { name: 'Open the menu' }));
        expect(openMenu).toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Search' }));
        expect(openSearch).toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Back to Projects' }));
        expect(crumbs[0].onClick).toHaveBeenCalled();
    });

    it('shows no menu or search outside the hub, and no back arrow on a top-level place', () => {
        viewportIs(false);
        render(<PageHeader title="Chats" />);
        expect(screen.queryByRole('button', { name: 'Open the menu' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
        expect(screen.queryByTestId('page-header-back')).toBeNull();
        expect(screen.getByRole('heading', { level: 1, name: 'Chats' })).not.toHaveAttribute('aria-current');
    });
});
