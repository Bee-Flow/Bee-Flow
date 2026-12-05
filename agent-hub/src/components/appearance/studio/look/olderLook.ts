// The server's stored default look, as Admin → Appearance → Look reads it: is it still an older look (a theme
// that is no longer offered, or custom values the old Look editor could set), and what a clean standard
// default is. The runtime keeps applying whatever is stored (ThemeContext, applyTheme, WallpaperLayer);
// only an administrator's choice replaces it.

import { DEFAULTS, THEME_PRESETS } from '@/components/appearance/ThemeContext.constants';
import type { ThemeSettings } from '@/components/appearance/ThemeContext.types';

/** The three themes the server's default may be set to here, as a member chooses their own. */
const STANDARD_MODES = ['light', 'dark', 'system'] as const;
export type StandardMode = (typeof STANDARD_MODES)[number];

export function isStandardMode(preset: string | undefined): preset is StandardMode {
    return (STANDARD_MODES as readonly string[]).includes(preset ?? '');
}

/** The stored default as GET /api/branding/admin answers it (every key may be missing on an old server). */
export type StoredLook = Partial<ThemeSettings>;

/** What makes a stored default an older look: the removed theme's name, and whether it has custom values. */
export interface OlderLook {
    /** The label of a theme that is no longer offered (Glass, Paper, ...), or null for Light, Dark or System. */
    theme: string | null;
    /** Custom colours, font, roundness, wallpaper or glass settings. */
    custom: boolean;
}

/** The custom values the old editor wrote, each with the value a standard default has (the store's DEFAULTS). */
const CUSTOM_KEYS = [
    'accent', 'radiusScale', 'font', 'glassIntensity', 'wallpaperPreset',
    'glassTint', 'glassLens', 'glassAnimation', 'glassGrain', 'glassBorder',
    'glassTierSubtle', 'glassTierDefault', 'glassTierOpaque',
] as const satisfies readonly (keyof ThemeSettings)[];

function differs(stored: StoredLook, key: (typeof CUSTOM_KEYS)[number]): boolean {
    const value = stored[key];
    if (value === undefined) return false;
    const standard = DEFAULTS[key];
    if (typeof value === 'string' && typeof standard === 'string') return value.toLowerCase() !== standard.toLowerCase();
    return value !== standard;
}

/** The older look a stored default still has, or null when it is a standard one. */
export function olderLookOf(stored: StoredLook): OlderLook | null {
    const preset = stored.preset ?? DEFAULTS.preset;
    const theme = isStandardMode(preset) ? null : (THEME_PRESETS.find((p) => p.id === preset)?.label ?? preset);
    const custom = Boolean(stored.wallpaperUrl) || CUSTOM_KEYS.some((key) => differs(stored, key));
    return theme || custom ? { theme, custom } : null;
}

/**
 * The PUT /api/branding/admin body that replaces an older look. The store MERGES a PUT into what is stored
 * (brandingStore.setOrgDefault), so every custom value is sent back at its default; allowUserOverride is
 * left out, so it stays as it is. The uploaded wallpaper is a separate file: DELETE /api/branding/wallpaper.
 */
export function standardLook(preset: StandardMode, palette: string): Partial<ThemeSettings> {
    return {
        preset,
        palette,
        accent: DEFAULTS.accent,
        radiusScale: DEFAULTS.radiusScale,
        font: DEFAULTS.font,
        wallpaperOverlay: DEFAULTS.wallpaperOverlay,
        glassIntensity: DEFAULTS.glassIntensity,
        wallpaperPreset: DEFAULTS.wallpaperPreset,
        glassTint: DEFAULTS.glassTint,
        glassLens: DEFAULTS.glassLens,
        glassAnimation: DEFAULTS.glassAnimation,
        glassGrain: DEFAULTS.glassGrain,
        glassBorder: DEFAULTS.glassBorder,
        glassTierSubtle: null,
        glassTierDefault: null,
        glassTierOpaque: null,
    };
}
