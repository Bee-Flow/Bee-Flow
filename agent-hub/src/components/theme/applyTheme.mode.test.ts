import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyThemeToDocument, resolvePalette, resolveThemeMode } from './applyTheme';

/**
 * A member's theme is Light, Dark or System, with a High contrast switch.
 * <html> always gets a real theme (light or dark for those three) and, with
 * the switch on, data-contrast="high", which the tokens in src/ui/tokens.css
 * pair with light or dark only.
 */
describe('resolveThemeMode', () => {
    it('follows the device for System', () => {
        expect(resolveThemeMode('system', false, true)).toEqual({ theme: 'dark', highContrast: false });
        expect(resolveThemeMode('system', false, false)).toEqual({ theme: 'light', highContrast: false });
    });

    it('keeps an organisation theme as it is, and pairs high contrast with the nearest of light and dark', () => {
        expect(resolveThemeMode('paper', false, false)).toEqual({ theme: 'paper', highContrast: false });
        expect(resolveThemeMode('paper', true, true)).toEqual({ theme: 'light', highContrast: true });
        expect(resolveThemeMode('obsidian', true, false)).toEqual({ theme: 'dark', highContrast: true });
        expect(resolveThemeMode('system', true, true)).toEqual({ theme: 'dark', highContrast: true });
        expect(resolveThemeMode(undefined, false, false)).toEqual({ theme: 'light', highContrast: false });
    });
});

describe('applyThemeToDocument mode', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('writes the resolved theme and the contrast attribute, and removes it again', () => {
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('dark'), media: query }));
        const root = document.createElement('html');
        applyThemeToDocument({ preset: 'system', highContrast: true }, root);
        expect(root.getAttribute('data-theme')).toBe('dark');
        expect(root.getAttribute('data-contrast')).toBe('high');

        applyThemeToDocument({ preset: 'light', highContrast: false }, root);
        expect(root.getAttribute('data-theme')).toBe('light');
        expect(root.hasAttribute('data-contrast')).toBe(false);
    });
});

describe('the colour theme over Light or Dark', () => {
    it('is drawn over plain Light or Dark, not over an organisation theme or with High contrast', () => {
        expect(resolvePalette('honey', { theme: 'light', highContrast: false })).toBe('honey');
        expect(resolvePalette('fjord', { theme: 'dark', highContrast: false })).toBe('fjord');
        expect(resolvePalette('fjord', { theme: 'paper', highContrast: false })).toBeNull();
        expect(resolvePalette('fjord', { theme: 'dark', highContrast: true })).toBeNull();
    });

    it('is Honey for someone who chose none, for an unknown one and for the plain grey look of before: there is no grey theme', () => {
        expect(resolvePalette(undefined, { theme: 'light', highContrast: false })).toBe('honey');
        expect(resolvePalette('standard', { theme: 'dark', highContrast: false })).toBe('honey');
        expect(resolvePalette('neon', { theme: 'light', highContrast: false })).toBe('honey');
    });

    it('sets data-palette on <html>, and takes it off for High contrast', () => {
        const root = document.createElement('html');
        applyThemeToDocument({ preset: 'dark', palette: 'sage', highContrast: false }, root);
        expect(root.getAttribute('data-theme')).toBe('dark');
        expect(root.getAttribute('data-palette')).toBe('sage');
        applyThemeToDocument({ preset: 'dark', palette: 'standard', highContrast: false }, root);
        expect(root.getAttribute('data-palette')).toBe('honey');
        applyThemeToDocument({ preset: 'dark', palette: 'sage', highContrast: true }, root);
        expect(root.hasAttribute('data-palette')).toBe(false);
    });
});
