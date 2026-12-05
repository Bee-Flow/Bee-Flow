import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULTS } from '@/components/appearance/ThemeContext.constants';
import { brandingWrapper, fakeBrandingServer } from '@/test/brandingAdminServer';
import { useServerLook } from './useServerLook';

/**
 * The data side of Admin → Appearance → Look: it reads the stored default (not the admin's own theme), a setting
 * is one PUT of that key alone, replacing an older look is one clean PUT plus the wallpaper removal (only when
 * there is one), and a failed write throws and leaves the stored default as it was.
 */

const STANDARD = { ...DEFAULTS, wallpaperUrl: null, allowUserOverride: true };
const GLASS = { ...STANDARD, preset: 'glass', accent: '#3b82f6', palette: 'fjord', allowUserOverride: false, wallpaperUrl: '/api/branding/wallpaper/wallpaper-1.png' };

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

async function mount() {
    const view = renderHook(() => useServerLook(), { wrapper: brandingWrapper() });
    await waitFor(() => expect(view.result.current.stored).not.toBeNull());
    return view;
}

describe('useServerLook', () => {
    it('reads the stored default and says whether it is an older look', async () => {
        fakeBrandingServer(GLASS);
        const { result } = await mount();
        expect(result.current.stored?.preset).toBe('glass');
        expect(result.current.older).toEqual({ theme: 'Glass', custom: true });
    });

    it('sends one setting alone, so the store keeps everything else', async () => {
        const server = fakeBrandingServer(STANDARD);
        const { result } = await mount();
        expect(result.current.older).toBeNull();
        await act(() => result.current.patch({ allowUserOverride: false }));
        expect(server.writes()).toEqual([{ request: 'PUT /api/branding/admin', body: { allowUserOverride: false } }]);
        await waitFor(() => expect(result.current.stored?.allowUserOverride).toBe(false));
    });

    it('replaces an older look with a clean default and removes the uploaded wallpaper', async () => {
        const server = fakeBrandingServer(GLASS);
        const { result } = await mount();
        await act(() => result.current.replaceWithStandard('dark'));
        expect(server.writes()).toEqual([
            {
                request: 'PUT /api/branding/admin',
                body: {
                    preset: 'dark', palette: 'fjord', accent: '#9ca3af', radiusScale: 1, font: 'inter', wallpaperOverlay: 0.1,
                    glassIntensity: 1, wallpaperPreset: 'mono', glassTint: 'neutral', glassLens: 'on', glassAnimation: 'off',
                    glassGrain: 'subtle', glassBorder: 'subtle', glassTierSubtle: null, glassTierDefault: null, glassTierOpaque: null,
                },
            },
            { request: 'DELETE /api/branding/wallpaper', body: undefined },
        ]);
        await waitFor(() => expect(result.current.older).toBeNull());
        expect(server.stored.allowUserOverride).toBe(false);
    });

    it('removes no wallpaper when there is none', async () => {
        const server = fakeBrandingServer({ ...STANDARD, preset: 'paper' });
        const { result } = await mount();
        await act(() => result.current.replaceWithStandard('light'));
        expect(server.writes().map((w) => w.request)).toEqual(['PUT /api/branding/admin']);
    });

    it('throws on a failed write, and is not saving any more', async () => {
        const server = fakeBrandingServer(STANDARD, { failWrites: true });
        const { result } = await mount();
        await act(async () => { await expect(result.current.patch({ preset: 'dark' })).rejects.toThrow(); });
        expect(result.current.saving).toBe(false);
        expect(result.current.stored?.preset).toBe('light');
        expect(server.stored.preset).toBe('light');
    });
});
