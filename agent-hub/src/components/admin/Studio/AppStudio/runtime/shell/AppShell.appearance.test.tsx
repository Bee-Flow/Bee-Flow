import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppShell from '../AppShell';
import { menuPalette } from './menuAppearance';

const screens = ['Overview', 'People', 'Places', 'Search', 'Calendar', 'Settings', 'Private'].map((name, i) => ({
    name, id: `scr_case0${i}`, menuLabel: i ? undefined : 'Home', description: `Details for ${name}`,
    visibleToRoles: i === 6 ? ['manager'] : undefined,
}));
const groups = [
    { id: 'nvg_work01', label: 'Work', screens: [screens[1].id, screens[2].id] },
    { id: 'nvg_more01', label: 'Administration', screens: [screens[5].id, screens[6].id] },
];
const navigate = vi.fn();
function shell(style: string, appearance: Record<string, unknown>, at = 0) {
    const nav = { style, appearance, groups, items: [{ id: 'nvi_link01', label: 'Private link', screenId: screens[6].id }] };
    return (
        <AppShell appId="probe" definition={{ screens, nav }} screenId={screens[at].id} previewRole="member" onNavigate={navigate}>
            <input aria-label="Draft" />
        </AppShell>
    );
}

beforeEach(() => {
    window.localStorage.clear();
    navigate.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('one menu across layouts', () => {
    it('does not replace the live page or change a title when the menu changes', async () => {
        const { container, rerender } = render(shell('tabs', {}));
        const draft = screen.getByRole('textbox');
        await userEvent.type(draft, 'Keep this');
        for (const style of ['sidebar', 'workspace', 'rail', 'mega', 'none', 'tabs']) {
            rerender(shell(style, { side: 'right', tone: 'dark', sidebarWidth: 279, showIcons: false }));
            expect(screen.getByRole('textbox')).toBe(draft);
            expect(draft).toHaveValue('Keep this');
            expect(screen.queryByText('Private link')).toBeNull();
            expect(container.querySelector('.app-shell')?.getAttribute('style')).toContain('--app-nav-w: 279px');
        }
        expect(screens[0].name).toBe('Overview');
        expect(within(screen.getByRole('navigation')).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    });

    it('finds screens by both title and menu label in each layout without showing restricted screens', async () => {
        const { rerender } = render(shell('workspace', { showSearch: false }, 1));
        const finder = () => screen.queryByRole('button', { name: 'Find a screen' });
        expect(finder()).toBeNull();
        for (const style of ['sidebar', 'rail', 'mega', 'tabs', 'workspace']) {
            rerender(shell(style, { showSearch: true }, 1));
            const user = userEvent.setup();
            await user.click(screen.getByRole('button', { name: 'Find a screen' }));
            const input = screen.getByRole('combobox', { name: 'Find a screen' });
            await user.type(input, 'Private');
            expect(screen.queryAllByRole('option')).toHaveLength(0);
            await user.clear(input);
            await user.type(input, style === 'rail' ? 'Home' : 'Overview');
            expect(screen.getByRole('option')).toHaveTextContent('Home');
            await user.keyboard('{Enter}');
            expect(navigate).toHaveBeenLastCalledWith(screens[0].id);
            expect(screen.queryByRole('dialog')).toBeNull();
        }
        rerender(shell('none', { showSearch: true }));
        expect(finder()).toBeNull();
    });

    it('keeps focus in the visible group and opens the destination group on navigation', async () => {
        const appearance = { groupStyle: 'accordion', showDescriptions: true };
        const { rerender } = render(shell('sidebar', appearance, 1));
        const group = screen.getByRole('button', { name: 'Work' });
        expect(group).toHaveAttribute('aria-expanded', 'true');
        expect(screen.queryByText('Settings')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Administration' }));
        expect(within(screen.getByRole('navigation')).queryByText('People')).toBeNull();
        expect(group).toHaveAttribute('aria-expanded', 'false');
        const calendar = screen.getByRole('button', { name: /^Calendar/ });
        calendar.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(screen.getByRole('button', { name: /^Settings/ })).toHaveFocus();
        rerender(shell('sidebar', appearance, 2));
        expect(screen.getByText('Details for Places')).toBeInTheDocument();
        expect(group).toHaveAttribute('aria-expanded', 'true');
        expect(screen.queryByText('Settings')).toBeNull();
    });

    it('uses the initial collapse state once, then respects the viewer', async () => {
        const ui = shell('workspace', { initialState: 'collapsed', side: 'right' });
        const { unmount } = render(ui);
        await userEvent.click(screen.getByRole('button', { name: 'Expand navigation' }));
        unmount();
        const { container } = render(ui);
        expect(container.querySelector('aside')).not.toHaveAttribute('data-collapsed');
        expect(container.querySelector('.app-menu-right')).toBeTruthy();
    });

    it('places four allowed screens below the page, preserving visibility and order in More', async () => {
        vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 844));
        const { container } = render(shell('workspace', { mobile: 'bottom' }));
        const nav = within(container.querySelector<HTMLElement>('.app-menu-bottom')!);
        expect(nav.getAllByRole('button').map(b => b.textContent)).toEqual(['Home', 'Search', 'Calendar', 'People', 'More']);
        await userEvent.click(nav.getByText('Search'));
        expect(navigate).toHaveBeenLastCalledWith(screens[3].id);
        await userEvent.click(nav.getByText('More'));
        const drawer = within(await screen.findByRole('dialog'));
        expect(drawer.queryByText('Private')).toBeNull();
        expect(drawer.queryByText('Private link')).toBeNull();
        await userEvent.click(drawer.getByText('Settings'));
        expect(navigate).toHaveBeenLastCalledWith(screens[5].id);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('preserves readable colours and replaces low contrast text on known surfaces', () => {
        expect(menuPalette({ tone: 'brand', text: '#111111', activeBackground: '#ffffff', activeText: '#ffffff',
            barBackground: '#ffffff', barText: '#182331' }, '#121212')).toMatchObject({
            text: '#ffffff', activeText: '#000000', barText: '#182331',
        });
    });
});
