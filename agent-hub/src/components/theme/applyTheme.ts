/**
 * applyTheme — the single function that writes a theme state into the document.
 *
 * Called from ThemeContext's useLayoutEffect on every state change. Keeping
 * this pure (no React, no module-level state) makes it unit-testable with a
 * JSDOM root and keeps the provider effect body trivial.
 *
 *   applyThemeToDocument(state)
 *     ├─ applyCoreVars       preset, accent, accent-fg, radius, font
 *     ├─ applyWallpaperVars  image url, overlay, [data-wallpaper-on]
 *     ├─ applyGlassVars      intensity, tint, lens, anim, grain, border
 *     └─ applyGlassTierOverrides    subtle/default/opaque per-tier values
 *
 * The `--accent-primary-fg` derivation uses a relative-luminance test so the
 * value reads as the WCAG-AA foreground colour for the chosen accent. Chat
 * bubbles, primary buttons, and any badge using `color: var(--accent-primary-fg)`
 * now stay readable when admins pick light accents (amber) or dark accents
 * (red) without each consumer hardcoding `text-black` or `text-white`.
 */

import type { GlassTier, ThemeSettings } from '../appearance/ThemeContext.types';

type ThemeInput = Partial<ThemeSettings>;

export const FONT_STACKS: Record<string, string> = {
    // The platform's own font where it has one. A desktop with none of them (most Linux installs) gets the bundled
    // Inter (marketing/self-hosted-fonts.css), not the distribution's sans-serif, which renders soft at these sizes.
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Inter', sans-serif",
    inter: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    plex: "'IBM Plex Sans', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    geist: "'Geist', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
};

export function applyThemeToDocument(state: ThemeInput, root: HTMLElement = document.documentElement): void {
    applyCoreVars(root, state);
    applyWallpaperVars(root, state);
    applyGlassVars(root, state);
    applyGlassTierOverrides(root, state);
}

/**
 * The stored default accent. It means "the theme's own accent", not a colour:
 * written inline it would beat every theme's `--accent-primary` (the ink of
 * light, the yellow of high-contrast, the clay of paper, the terracotta of
 * sepia), because a style attribute on <html> outranks `[data-theme]`.
 */
export const THEME_DEFAULT_ACCENT = '#9ca3af';

/** The organisation themes drawn on a light page: high contrast pairs them with Light. */
const LIGHT_PRESETS = new Set(['light', 'paper', 'sepia', 'glass']);

/**
 * The theme <html> gets for a preset. `system` follows the device. High
 * contrast is drawn on Light or Dark only (src/ui/tokens.css), so with the
 * switch on an organisation theme becomes the nearest of the two.
 */
export function resolveThemeMode(preset: string | undefined, highContrast: boolean | undefined, prefersDark: boolean): { theme: string; highContrast: boolean } {
    let theme = preset || 'light';
    if (theme === 'system') theme = prefersDark ? 'dark' : 'light';
    if (highContrast) theme = LIGHT_PRESETS.has(theme) ? 'light' : 'dark';
    return { theme, highContrast: Boolean(highContrast) };
}

/** Whether the device asks for a dark page (false where it cannot say). */
export function prefersDarkScheme(view: (Window & typeof globalThis) | null = typeof window === 'undefined' ? null : window): boolean {
    try {
        return Boolean(view?.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    } catch {
        return false;
    }
}

/** The mode a preset is drawn in on this device: Dark, System on a dark device, otherwise Light (the colour theme previews use it). */
export function previewModeOf(preset: string): 'light' | 'dark' {
    if (preset === 'dark') return 'dark';
    return preset === 'system' && prefersDarkScheme() ? 'dark' : 'light';
}

/** The colour themes drawn over Light and Dark (src/ui/palettes.css); 'standard' is the plain look. */
export const PALETTES = ['standard', 'honey', 'fjord', 'sage', 'plum'] as const;

/**
 * The colour theme <html> gets, or null: only over plain Light or Dark (an organisation's own theme has its
 * own colours), and never with High contrast, which has colours of its own.
 */
export function resolvePalette(palette: string | undefined, mode: { theme: string; highContrast: boolean }): string | null {
    if (!palette || palette === 'standard' || mode.highContrast) return null;
    if (mode.theme !== 'light' && mode.theme !== 'dark') return null;
    return (PALETTES as readonly string[]).includes(palette) ? palette : null;
}

function applyCoreVars(root: HTMLElement, state: ThemeInput): void {
    const mode = resolveThemeMode(state.preset, state.highContrast, prefersDarkScheme(root.ownerDocument?.defaultView ?? null));
    root.setAttribute('data-theme', mode.theme);
    if (mode.highContrast) root.setAttribute('data-contrast', 'high');
    else root.removeAttribute('data-contrast');
    const palette = resolvePalette(state.palette, mode);
    if (palette) root.setAttribute('data-palette', palette);
    else root.removeAttribute('data-palette');
    if (state.accent && state.accent.toLowerCase() !== THEME_DEFAULT_ACCENT) {
        root.style.setProperty('--accent-primary', state.accent);
        root.style.setProperty('--accent-primary-fg', readableForeground(state.accent));
    } else {
        root.style.removeProperty('--accent-primary');
        root.style.removeProperty('--accent-primary-fg');
    }
    if (state.radiusScale) {
        root.style.setProperty('--radius-scale', String(state.radiusScale));
    }
    if (state.font && FONT_STACKS[state.font]) {
        root.style.setProperty('--font-sans', FONT_STACKS[state.font]);
    }
}

function applyWallpaperVars(root: HTMLElement, state: ThemeInput): void {
    if (state.wallpaperOverlay !== undefined && state.wallpaperOverlay !== null) {
        root.style.setProperty('--wallpaper-overlay', `rgba(255, 255, 255, ${state.wallpaperOverlay})`);
    }
    if (state.wallpaperUrl) {
        root.style.setProperty('--wallpaper-image', `url("${state.wallpaperUrl}")`);
        root.setAttribute('data-wallpaper-on', 'image');
    } else {
        root.style.setProperty('--wallpaper-image', 'none');
        root.removeAttribute('data-wallpaper-on');
    }
}

function applyGlassVars(root: HTMLElement, state: ThemeInput): void {
    if (state.glassIntensity !== undefined && state.glassIntensity !== null) {
        root.style.setProperty('--glass-intensity', String(state.glassIntensity));
    }
    if (state.wallpaperPreset) root.setAttribute('data-wallpaper', state.wallpaperPreset);
    if (state.glassTint)       root.setAttribute('data-glass-tint', state.glassTint);
    if (state.glassLens)       root.setAttribute('data-lens', state.glassLens);
    if (state.glassAnimation)  root.setAttribute('data-anim', state.glassAnimation);
    if (state.glassGrain)      root.setAttribute('data-glass-grain', state.glassGrain);
    if (state.glassBorder)     root.setAttribute('data-glass-border', state.glassBorder);
}

function applyGlassTierOverrides(root: HTMLElement, state: ThemeInput): void {
    writeTier(root, 'subtle',  state.glassTierSubtle);
    writeTier(root, 'default', state.glassTierDefault);
    writeTier(root, 'opaque',  state.glassTierOpaque);
}

function writeTier(root: HTMLElement, key: string, tier: GlassTier | null | undefined): void {
    if (tier && typeof tier === 'object') {
        root.style.setProperty(`--glass-tier-${key}-blur`, `${tier.blur}px`);
        root.style.setProperty(`--glass-tier-${key}-saturate`, `${tier.saturate}%`);
        root.style.setProperty(`--glass-tier-${key}-brightness`, String(tier.brightness));
    } else {
        root.style.removeProperty(`--glass-tier-${key}-blur`);
        root.style.removeProperty(`--glass-tier-${key}-saturate`);
        root.style.removeProperty(`--glass-tier-${key}-brightness`);
    }
}

/**
 * Pick the most-readable foreground colour (#000 or #fff) for an arbitrary
 * background hex. Uses the relative-luminance formula from the WCAG spec —
 * the same test browsers use for AA contrast.
 *
 * Accepts `#rgb`, `#rrggbb`, or `#rrggbbaa`. Returns `#fff` for unknown input.
 */
export function readableForeground(hex?: string | null): string {
    if (typeof hex !== 'string' || !hex.startsWith('#')) return '#ffffff';
    const stripped = hex.slice(1);
    let r: number, g: number, b: number;
    if (stripped.length === 3) {
        r = parseInt(stripped[0] + stripped[0], 16);
        g = parseInt(stripped[1] + stripped[1], 16);
        b = parseInt(stripped[2] + stripped[2], 16);
    } else if (stripped.length === 6 || stripped.length === 8) {
        r = parseInt(stripped.slice(0, 2), 16);
        g = parseInt(stripped.slice(2, 4), 16);
        b = parseInt(stripped.slice(4, 6), 16);
    } else {
        return '#ffffff';
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#ffffff';
    const lin = (c: number): number => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    // Crossover where black text starts beating white under the WCAG contrast
    // formula: (L+0.05)/0.05 > 1.05/(L+0.05) → L > √0.0525 − 0.05 ≈ 0.179.
    // The previous midpoint test (L > 0.5) chose WHITE for every mid-luminance
    // accent — the default grey #9ca3af (L ≈ 0.36) got white at 2.54:1 when
    // black measures 8.3:1, which is the exact failure this function's doc
    // comment promises to prevent.
    return L > 0.179 ? '#000000' : '#ffffff';
}
