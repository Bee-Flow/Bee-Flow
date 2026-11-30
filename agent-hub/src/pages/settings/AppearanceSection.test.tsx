import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import ThemeContext from '../../components/appearance/ThemeContext';
import { withQueryClient } from '@/test/render';
import AppearanceSection from './AppearanceSection';

/**
 * Settings → Appearance. Pinned: the page title is the same h2 every settings
 * page uses, in both the open and the locked state, a preset pick goes to the
 * user override, and the icon pack a person uses is chosen here (it moved out
 * of the whole-server Appearance page), only once they have a pack.
 */

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let packs: Array<{ id: string; name: string; icons?: Record<string, unknown> }> = [];
let fetchSpy: MockInstance<typeof fetch>;
const activations = () => fetchSpy.mock.calls.filter(c => String(c[0]).includes('/activate'));

beforeEach(() => {
    packs = [];
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => (
        String(url).includes('/activate') ? json({ success: true }) : json({ packs, activeIconPackId: null, categories: [] })
    ));
});
afterEach(() => { fetchSpy.mockRestore(); });

function renderWith(theme: Record<string, unknown>) {
    return render(withQueryClient(
        <ThemeContext.Provider value={theme as never}>
            <AppearanceSection />
        </ThemeContext.Provider>,
    ));
}

describe('AppearanceSection', () => {
    it('names the page with an h2 and offers exactly Light, Dark and System and a High contrast switch', async () => {
        const setUserOverride = vi.fn().mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderWith({ allowUserOverride: true, preset: 'dark', highContrast: false, setUserOverride });

        expect(screen.getByRole('heading', { level: 2, name: 'Appearance' })).toBeInTheDocument();
        const group = screen.getByRole('radiogroup', { name: 'Theme' });
        expect(Array.from(group.querySelectorAll('[role="radio"]')).map((r) => r.textContent)).toEqual(['Light', 'Dark', 'System']);
        expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
        for (const gone of ['Paper', 'Sepia', 'Glass', 'Glass Dark', 'Obsidian']) expect(screen.queryByText(gone)).toBeNull();

        await user.click(screen.getByRole('radio', { name: 'System' }));
        expect(setUserOverride).toHaveBeenCalledWith({ preset: 'system' });

        await user.click(screen.getByRole('switch', { name: /High contrast/ }));
        expect(setUserOverride).toHaveBeenCalledWith({ highContrast: true });
    });

    it('offers the colour themes over Light or Dark, each drawn in its own colours, and saves the choice', async () => {
        const setUserOverride = vi.fn().mockResolvedValue(undefined);
        renderWith({ allowUserOverride: true, preset: 'dark', palette: 'standard', highContrast: false, setUserOverride });
        const group = screen.getByRole('radiogroup', { name: 'Colour theme' });
        expect(within(group).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['Honey', 'Fjord', 'Sage', 'Plum']);
        // The plain grey look of before is no choice any more: whoever had it sees Honey.
        expect(within(group).getByRole('radio', { name: 'Honey' })).toHaveAttribute('aria-checked', 'true');
        // The preview carries the theme's attributes, in the mode on screen, so the real tokens paint it.
        const preview = within(group).getByRole('radio', { name: 'Fjord' }).querySelector('[data-palette]');
        expect(preview).toHaveAttribute('data-palette', 'fjord');
        expect(preview).toHaveAttribute('data-theme', 'dark');
        await userEvent.setup().click(within(group).getByRole('radio', { name: 'Fjord' }));
        expect(setUserOverride).toHaveBeenCalledWith({ palette: 'fjord' });
    });

    it('says the colour theme waits while High contrast is on', () => {
        renderWith({ allowUserOverride: true, preset: 'light', palette: 'honey', highContrast: true, setUserOverride: vi.fn() });
        expect(screen.getByTestId('palette-unavailable')).toHaveTextContent('High contrast has colours of its own');
    });

    it('says why the theme changed for a member moved off a removed theme, until dismissed', async () => {
        const setUserOverride = vi.fn().mockResolvedValue(undefined);
        renderWith({ allowUserOverride: true, preset: 'light', themeMovedFrom: 'paper', setUserOverride });
        expect(screen.getByText('The Paper theme is no longer available, so Bee Flow now uses Light.')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(setUserOverride).toHaveBeenCalledWith({ themeNoticeSeen: true });
    });

    it('shows the organisation theme as no choice of their own yet', () => {
        renderWith({ allowUserOverride: true, preset: 'paper', setUserOverride: vi.fn() });
        const modes = within(screen.getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio');
        expect(modes.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
        expect(screen.getByText("You use your organisation's theme. Pick one to use your own.")).toBeInTheDocument();
        // A colour theme shows over Light or Dark only.
        expect(screen.getByTestId('palette-unavailable')).toHaveTextContent('pick one of them above');
    });

    it('keeps the same title when the organisation locked the appearance', () => {
        renderWith({ allowUserOverride: false, preset: 'paper' });

        expect(screen.getByRole('heading', { level: 2, name: 'Appearance' })).toBeInTheDocument();
        expect(screen.getByText('Paper')).toBeInTheDocument();
        expect(screen.queryByRole('radio', { name: /Light/ })).toBeNull();
    });

    it('shows no icon-pack choice while the person has no pack of their own', async () => {
        renderWith({ allowUserOverride: true, preset: 'dark', setUserOverride: vi.fn() });
        await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
        expect(screen.queryByRole('radiogroup', { name: 'Icon pack' })).toBeNull();
    });

    it('lets the person pick the icon pack they use, also when the theme is locked', async () => {
        packs = [{ id: 'p1', name: 'Line icons', icons: { 'tools.search': {} } }];
        const user = userEvent.setup();
        renderWith({ allowUserOverride: false, preset: 'paper' });

        const group = await screen.findByRole('radiogroup', { name: 'Icon pack' });
        expect(group).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: /Standard icons/ })).toHaveAttribute('aria-checked', 'true');

        await user.click(screen.getByRole('radio', { name: /Line icons/ }));
        await waitFor(() => expect(activations().length).toBeGreaterThan(0));
        expect(String(activations()[0][0])).toContain('/api/icons/p1/activate');
        expect(await screen.findByText(/Saved/)).toBeInTheDocument();
    });
});
