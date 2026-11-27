import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyThemeToDocument, resolveThemeMode } from './applyTheme';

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
