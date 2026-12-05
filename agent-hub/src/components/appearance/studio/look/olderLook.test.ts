import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '@/components/appearance/ThemeContext.constants';
import { isStandardMode, olderLookOf, standardLook } from './olderLook';

/**
 * What counts as an older look on Admin → Appearance → Look, and the clean default that replaces it.
 * The clean default is pinned as a literal: server/stores/brandingStore.serverDefault.test.js and
 * server/routes/branding.validation.test.js pin the same body against the store's DEFAULTS and the route's schema.
 */

const STANDARD = { ...DEFAULTS, wallpaperUrl: null };

describe('olderLookOf', () => {
    it('is null for Light, Dark and System with the standard values', () => {
        for (const preset of ['light', 'dark', 'system']) expect(olderLookOf({ ...STANDARD, preset, palette: 'honey' })).toBeNull();
        // An old server may leave keys out: a missing value is the default.
        expect(olderLookOf({ preset: 'dark' })).toBeNull();
    });

    it('names a theme that is no longer offered by its label', () => {
        expect(olderLookOf({ ...STANDARD, preset: 'glass-dark' })).toEqual({ theme: 'Glass Dark', custom: false });
        expect(olderLookOf({ ...STANDARD, preset: 'high-contrast' })).toEqual({ theme: 'High Contrast', custom: false });
        expect(olderLookOf({ ...STANDARD, preset: 'custom' })).toEqual({ theme: 'Custom', custom: false });
    });

    it.each([
        ['an accent', { accent: '#3b82f6' }],
        ['a roundness', { radiusScale: 1.2 }],
        ['a font', { font: 'system' }],
        ['an uploaded wallpaper', { wallpaperUrl: '/api/branding/wallpaper/wallpaper-1.png' }],
        ['a glass intensity', { glassIntensity: 2 }],
        ['a mood', { wallpaperPreset: 'sand' }],
        ['a glass tint', { glassTint: 'warm' }],
        ['a glass border', { glassBorder: 'iridescent' }],
        ['a glass tier', { glassTierSubtle: { blur: 10, saturate: 170, brightness: 1.05 } }],
    ])('counts %s as custom', (_what, change) => {
        expect(olderLookOf({ ...STANDARD, preset: 'light', ...change })).toEqual({ theme: null, custom: true });
    });

    it('reads an accent in capitals as the same colour', () => {
        expect(olderLookOf({ ...STANDARD, accent: DEFAULTS.accent.toUpperCase() })).toBeNull();
    });

    it('reports both a removed theme and custom values', () => {
        expect(olderLookOf({ ...STANDARD, preset: 'paper', accent: '#b45309' })).toEqual({ theme: 'Paper', custom: true });
    });
});

describe('standardLook', () => {
    it('sends every custom value back at its default, the palette as chosen, and leaves allowUserOverride out', () => {
        expect(standardLook('dark', 'plum')).toEqual({
            preset: 'dark', palette: 'plum', accent: '#9ca3af', radiusScale: 1, font: 'inter', wallpaperOverlay: 0.1,
            glassIntensity: 1, wallpaperPreset: 'mono', glassTint: 'neutral', glassLens: 'on', glassAnimation: 'off',
            glassGrain: 'subtle', glassBorder: 'subtle', glassTierSubtle: null, glassTierDefault: null, glassTierOpaque: null,
        });
    });

    it('is not an older look itself', () => {
        expect(olderLookOf(standardLook('system', 'standard'))).toBeNull();
    });
});

describe('isStandardMode', () => {
    it('is Light, Dark and System only', () => {
        expect(['light', 'dark', 'system', 'glass', 'paper', undefined].map(isStandardMode)).toEqual([true, true, true, false, false, false]);
    });
});
