/** One glass tier's override: blur in px, saturate in %, brightness as a factor. */
export interface GlassTier {
    blur: number;
    saturate: number;
    brightness: number;
}

/** The knobs a theme is made of, as the branding endpoints send and take them. */
export interface ThemeSettings {
    preset: string;
    /** The colour theme drawn over Light or Dark (src/ui/palettes.css); 'standard' is the plain look. */
    palette: string;
    accent: string;
    radiusScale: number;
    font: string;
    wallpaperOverlay: number;
    glassIntensity: number;
    wallpaperPreset: string;
    glassTint: string;
    glassLens: string;
    glassAnimation: string;
    glassGrain: string;
    glassBorder: string;
    glassTierSubtle: GlassTier | null;
    glassTierDefault: GlassTier | null;
    glassTierOpaque: GlassTier | null;
    wallpaperUrl: string | null;
    allowUserOverride: boolean;
    /** The member's High contrast switch (on top of light, dark or system). */
    highContrast: boolean;
    /** The removed personal theme this member was moved from, until they have seen the notice. */
    themeMovedFrom: string | null;
    source: string;
}

export interface ThemeState extends ThemeSettings {
    loading: boolean;
    error: string | null;
}

/** What a member saves: their own knobs, and that they have seen the moved-theme notice. */
export type UserThemePatch = Partial<ThemeSettings> & { themeNoticeSeen?: true };

interface ThemeActions {
    setUserOverride: (patch: UserThemePatch) => Promise<unknown>;
    clearUserOverride: () => Promise<unknown>;
    setAdminDefault: (patch: Partial<ThemeSettings>) => Promise<unknown>;
    uploadWallpaper: (file: File | Blob) => Promise<unknown>;
    deleteWallpaper: () => Promise<void>;
    reload: () => Promise<void>;
    /** A screen draws the document in another preset while it is mounted (null: back to the theme's own). */
    setScreenPreset: (presetFor: ((preset: string) => string) | null) => void;
}

export type ThemeContextValue = ThemeState & ThemeActions;

export interface PreviewMode {
    inPreview: boolean;
    initial: Partial<ThemeSettings> | null;
}

export interface ThemeOption {
    id: string;
    label: string;
}

export interface ThemeProviderProps {
    children?: React.ReactNode;
    initialOverride?: Partial<ThemeSettings> | null;
}
