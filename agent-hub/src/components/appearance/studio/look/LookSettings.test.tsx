import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULTS } from '@/components/appearance/ThemeContext.constants';
import { toast } from '@/components/shared/Toast';
import { brandingWrapper, fakeBrandingServer } from '@/test/brandingAdminServer';
import LookSettings from './LookSettings';

/**
 * Admin → Appearance → Look. Pinned: the member's controls for the server's default (Light / Dark / System,
 * the colour theme, the allow switch), each saving at once with one PUT of its own key; no editor of the old
 * look (no accent, wallpaper, font, preview, Save); the older-look notice only for an older look, and its way
 * out behind a confirmation that writes a clean default and removes the wallpaper; a failed save says so and
 * the control shows what is stored.
 */

const STANDARD = { ...DEFAULTS, wallpaperUrl: null, allowUserOverride: true };
const CLEAN_REST = {
    accent: '#9ca3af', radiusScale: 1, font: 'inter', wallpaperOverlay: 0.1,
    glassIntensity: 1, wallpaperPreset: 'mono', glassTint: 'neutral', glassLens: 'on', glassAnimation: 'off',
    glassGrain: 'subtle', glassBorder: 'subtle', glassTierSubtle: null, glassTierDefault: null, glassTierOpaque: null,
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

async function show() {
    render(<LookSettings />, { wrapper: brandingWrapper() });
    return screen.findByRole('radiogroup', { name: 'Default theme' });
}

describe('LookSettings', () => {
    it('offers Light, Dark and System, the colour theme and the allow switch, and nothing of the old editor', async () => {
        fakeBrandingServer({ ...STANDARD, preset: 'dark' });
        const modes = await show();
        expect(within(modes).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Light', 'Dark', 'System']);
        expect(within(modes).getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByText('People see this until they choose their own.')).toBeInTheDocument();
        expect(screen.getByRole('radiogroup', { name: 'Colour theme' })).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'People may choose their own theme' })).toBeChecked();
        expect(screen.queryByRole('status')).toBeNull();
        for (const gone of [/accent/i, /wallpaper/i, /typography/i, /preview/i, /^Save/, /High contrast$/]) {
            expect(screen.queryByRole('button', { name: gone })).toBeNull();
            expect(screen.queryByRole('heading', { name: gone })).toBeNull();
        }
    });

    it('saves each control at once with a PUT of its own key', async () => {
        const server = fakeBrandingServer(STANDARD);
        const user = userEvent.setup();
        const modes = await show();
        await user.click(within(modes).getByRole('radio', { name: 'System' }));
        await waitFor(() => expect(within(modes).getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true'));
        await user.click(screen.getByRole('radio', { name: 'Honey' }));
        await waitFor(() => expect(screen.getByRole('radio', { name: 'Honey' })).toHaveAttribute('aria-checked', 'true'));
        // The label is the switch's label: a click on the words switches it.
        await user.click(screen.getByText('People may choose their own theme'));
        await waitFor(() => expect(screen.getByRole('switch', { name: 'People may choose their own theme' })).not.toBeChecked());
        expect(server.writes()).toEqual([
            { request: 'PUT /api/branding/admin', body: { preset: 'system' } },
            { request: 'PUT /api/branding/admin', body: { palette: 'honey' } },
            { request: 'PUT /api/branding/admin', body: { allowUserOverride: false } },
        ]);
        expect(screen.getByText('Everyone sees this: people may not choose their own.')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('names an older look in one notice, and replaces it only after a confirmation', async () => {
        const server = fakeBrandingServer({ ...STANDARD, preset: 'glass', accent: '#3b82f6', palette: 'sage', wallpaperUrl: '/api/branding/wallpaper/wallpaper-1.png' });
        const user = userEvent.setup();
        await show();
        expect(screen.getByRole('status')).toHaveTextContent('This server still uses the older Glass look, with custom colours, font or wallpaper. It can no longer be edited here.');

        await user.click(screen.getByRole('button', { name: 'Use the standard look' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Replace the older look?');
        expect(dialog).toHaveTextContent('Everyone on this server gets Light as the default');
        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(server.writes()).toEqual([]);

        await user.click(screen.getByRole('button', { name: 'Use the standard look' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace for everyone' }));
        await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
        expect(server.writes()).toEqual([
            { request: 'PUT /api/branding/admin', body: { preset: 'light', palette: 'sage', ...CLEAN_REST } },
            { request: 'DELETE /api/branding/wallpaper', body: undefined },
        ]);
    });

    it('asks first when Light, Dark or System is chosen over an older look, then writes the clean default', async () => {
        const server = fakeBrandingServer({ ...STANDARD, preset: 'light', radiusScale: 1.3, allowUserOverride: false });
        const user = userEvent.setup();
        const modes = await show();
        expect(screen.getByRole('status')).toHaveTextContent('This server still uses an older look, with custom colours, font or wallpaper.');
        await user.click(within(modes).getByRole('radio', { name: 'Dark' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Everyone on this server gets Dark as the default');
        await user.click(within(dialog).getByRole('button', { name: 'Replace for everyone' }));
        await waitFor(() => expect(within(modes).getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true'));
        // allowUserOverride is not sent: it stays as it was.
        expect(server.writes()).toEqual([{ request: 'PUT /api/branding/admin', body: { preset: 'dark', palette: 'standard', ...CLEAN_REST } }]);
        expect(server.stored.allowUserOverride).toBe(false);
    });

    it('says why the colour theme does not show over an older theme, and the switch never resets anything', async () => {
        const server = fakeBrandingServer({ ...STANDARD, preset: 'obsidian' });
        const user = userEvent.setup();
        const modes = await show();
        expect(within(modes).getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
        expect(screen.getByTestId('palette-unavailable')).toHaveTextContent('A colour theme shows over Light or Dark');
        await user.click(screen.getByRole('switch', { name: 'People may choose their own theme' }));
        await waitFor(() => expect(server.writes()).toHaveLength(1));
        expect(server.writes()).toEqual([{ request: 'PUT /api/branding/admin', body: { allowUserOverride: false } }]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says when a save failed, and the control shows what is stored', async () => {
        fakeBrandingServer(STANDARD, { failWrites: true });
        const failed = vi.spyOn(toast, 'error');
        const user = userEvent.setup();
        const modes = await show();
        await user.click(within(modes).getByRole('radio', { name: 'Dark' }));
        await waitFor(() => expect(failed).toHaveBeenCalledWith('The change could not be saved. Try again.'));
        expect(within(modes).getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
        await waitFor(() => expect(within(modes).getByRole('radio', { name: 'Dark' })).toBeEnabled());
    });
});
