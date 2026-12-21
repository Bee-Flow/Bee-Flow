/**
 * App Studio runtime — theme → scoped CSS custom properties.
 *
 * The theme schema (keys, enum values, defaults, presets) is owned by
 * server/appStudio/componentSpecs.js (THEME_SPEC / THEME_PRIMARY_PRESETS —
 * AUTHORITATIVE). The maps below are mirrored verbatim; keep them in lockstep.
 *
 * Components always use the platform tokens (--bg-primary/--text-primary/…)
 * for text and surfaces; the --app-* vars only drive accent color, radius and
 * spacing, so one theme picker restyles the whole app without fighting the
 * host light/dark theme.
 *
 * Two OPTIONAL colours ride along (themeSpec.js): `accent`, the call-to-action
 * family that primary buttons and form submits paint with (unset = the
 * primary family, so nothing changes for a theme that never chose one), and
 * `canvas`, the page ground. --app-canvas is emitted ONLY when set: every root
 * paints `var(--app-canvas, var(--bg-primary))` (CANVAS_GROUND), so an absent
 * var IS the platform ground — light, dark or high-contrast — untouched. appearance:'auto' therefore needs no work at all —
 * the platform vars already flip; 'light'/'dark' are stamped as a
 * data-app-appearance attribute (plus color-scheme) for targeted overrides.
 */

// Mirror of THEME_PRIMARY_PRESETS in server/appStudio/componentSpecs.js
// (authoritative — no purple/violet/indigo hues by house rule).
export const APP_COLOR_PRESETS = [
    '#0F766E', // teal (default)
    '#0369A1', // sky
    '#1D4ED8', // blue
    '#0891B2', // cyan
    '#047857', // emerald
    '#4D7C0F', // lime
    '#B45309', // amber
    '#C2410C', // orange
    '#B91C1C', // red
    '#BE185D', // pink
    '#334155', // slate
    '#57534E', // stone
];

const RADIUS_PX: Record<string, string> = { none: '0px', sm: '4px', md: '8px', lg: '12px', xl: '16px' };
const DENSITY_MULT: Record<string, string> = { compact: '0.75', comfortable: '1', spacious: '1.25' };
const FONT_SCALE_PX: Record<string, string> = { sm: '14px', md: '15px', lg: '16px' };

const DEFAULT_PRIMARY = APP_COLOR_PRESETS[0];

/** What every app root paints as its ground: the theme canvas when set, else
 *  the platform's own. One string, so no root can fall out of step. */
export const CANVAS_GROUND = 'var(--app-canvas, var(--bg-primary))';

function parseHex(hex: unknown) {
    if (typeof hex !== 'string') return null;
    const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

function relativeLuminance(hex: string) {
    const rgb = parseHex(hex);
    if (!rgb) return null;
    const channel = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

/** Keep an authored colour where it reads against a known background. */
export function readableOn(background: string, foreground?: string) {
    const bg = relativeLuminance(background);
    const fg = foreground && relativeLuminance(foreground);
    if (foreground && bg !== null && typeof fg === 'number') {
        if ((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5) return foreground;
    }
    return bestContrast(background);
}

/** Choose black or white by contrast ratio. Unparseable input assumes a dark background. */
export function bestContrast(hex: string) {
    const luminance = relativeLuminance(hex);
    if (luminance === null) return '#ffffff';
    // Compare the two ratios rather than guessing a crossover. The old 0.4
    // threshold sat far above the real one (~0.179), so every mid-luminance
    // primary — most brand colours — got white text where black reads better.
    const onWhite = 1.05 / (luminance + 0.05);
    const onBlack = (luminance + 0.05) / 0.05;
    return onBlack >= onWhite ? '#000000' : '#ffffff';
}

/** ~10% alpha tint of the primary, for soft backgrounds (badges, tint fills). */
function softTint(hex: string) {
    const rgb = parseHex(hex) || parseHex(DEFAULT_PRIMARY);
    return `rgba(${rgb?.r}, ${rgb?.g}, ${rgb?.b}, 0.1)`;
}

/**
 * themeVars(theme) → inline-style object to spread onto the app root.
 * Every value falls back to the schema default so a partial/absent theme
 * still renders sanely.
 */
interface AppTheme {
    primary?: string;
    radius?: string;
    density?: string;
    fontScale?: string;
    appearance?: string;
    accent?: string;
    canvas?: string;
}

export function themeVars(theme: unknown) {
    const t = (theme || {}) as AppTheme;
    const primary = typeof t.primary === 'string' && parseHex(t.primary) ? t.primary : DEFAULT_PRIMARY;
    const accent = typeof t.accent === 'string' && parseHex(t.accent) ? t.accent : primary;
    const vars: Record<string, string | undefined> = {
        '--app-primary': primary,
        '--app-primary-soft': softTint(primary),
        '--app-primary-contrast': bestContrast(primary),
        '--app-accent': accent,
        '--app-accent-soft': softTint(accent),
        '--app-accent-contrast': bestContrast(accent),
        '--app-radius': RADIUS_PX[t.radius ?? ''] || RADIUS_PX.md,
        '--app-space': DENSITY_MULT[t.density ?? ''] || DENSITY_MULT.comfortable,
        fontSize: FONT_SCALE_PX[t.fontScale ?? ''] || FONT_SCALE_PX.md,
    };
    if (parseHex(t.canvas)) vars['--app-canvas'] = t.canvas;
    // 'light'/'dark' pin the browser color-scheme for form controls etc.;
    // 'auto' (default) simply inherits whatever the platform is doing.
    if (t.appearance === 'light' || t.appearance === 'dark') {
        vars.colorScheme = t.appearance;
    }
    return vars;
}

export default themeVars;
