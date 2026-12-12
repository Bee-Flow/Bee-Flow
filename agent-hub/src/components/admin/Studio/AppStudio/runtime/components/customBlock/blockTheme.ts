/**
 * App Studio runtime: the app's look as a `custom_block` receives it.
 *
 * A frame cannot read the page's CSS variables, so the host resolves them where the block
 * sits (the app's theme and design, light or dark, are all in effect there) and writes plain
 * values into the frame document. A token the page does not define falls back to a neutral
 * light value.
 */

/** The app's look, resolved to plain CSS values (a frame cannot read the app's variables). */
export interface BlockTheme {
    appearance: 'light' | 'dark';
    primary: string;
    primaryContrast: string;
    /** The primary at about 10% (themeVars.ts softTint): a tint fill behind a badge or a selected row. */
    primarySoft: string;
    accent: string;
    background: string;
    surface: string;
    text: string;
    textMuted: string;
    border: string;
    success: string;
    warning: string;
    danger: string;
    /** The app's resting elevation (app-tokens.css --app-shadow-1; a ring in the high-contrast host theme). */
    shadow: string;
    /** The app's raised elevation (--app-shadow-2): a popover, a hero card. */
    shadowLg: string;
    radius: string;
    /** The spacing unit: 4px times the app's density (themeVars.ts --app-space). */
    space: string;
    font: string;
    /** The heading role's stack (fonts/fontRoles.ts --app-font-heading), else the body font. */
    fontHeading: string;
}

const FALLBACK_PRIMARY = '#0F766E';

/**
 * Outside an app shell (no tokens at all) the frame still gets a usable value for every key. The
 * soft tint is mixed from the primary rather than spelled out, and there is no elevation there.
 */
export const FALLBACK_THEME: BlockTheme = {
    appearance: 'light',
    primary: FALLBACK_PRIMARY,
    primaryContrast: '#ffffff',
    primarySoft: `color-mix(in srgb, ${FALLBACK_PRIMARY} 10%, transparent)`,
    accent: FALLBACK_PRIMARY,
    background: '#ffffff',
    surface: '#ffffff',
    text: '#111827',
    textMuted: '#6b7280',
    border: '#e5e7eb',
    success: '#059669',
    warning: '#d97706',
    danger: '#dc2626',
    shadow: 'none',
    shadowLg: 'none',
    radius: '8px',
    space: '4px',
    font: 'system-ui, sans-serif',
    fontHeading: 'system-ui, sans-serif',
};

type ColorKey = 'primary' | 'primaryContrast' | 'primarySoft' | 'accent' | 'background' | 'surface' | 'text' | 'textMuted' | 'border'
    | 'success' | 'warning' | 'danger';

/**
 * Per colour, the page variables that hold it, first one defined wins. The status colours are
 * the host theme's (themes.css, index.css): the app scope re-declares the grounds and inks for a
 * light or dark app (app-tokens.css) but keeps these, so they read the same on both.
 */
const COLOR_SOURCES: ReadonlyArray<[ColorKey, readonly string[]]> = [
    ['primary', ['--app-primary']],
    ['primaryContrast', ['--app-primary-contrast']],
    ['primarySoft', ['--app-primary-soft']],
    ['accent', ['--app-accent', '--app-primary']],
    ['background', ['--app-canvas', '--bg-primary']],
    ['surface', ['--bg-card', '--bg-primary']],
    ['text', ['--text-primary']],
    ['textMuted', ['--text-muted', '--text-secondary']],
    ['border', ['--border-default']],
    ['success', ['--success']],
    ['warning', ['--warning']],
    ['danger', ['--error']],
];

/** Per elevation, the page variable that holds it (a list of shadows, resolved like a colour). */
const SHADOW_SOURCES: ReadonlyArray<['shadow' | 'shadowLg', string]> = [
    ['shadow', '--app-shadow-1'],
    ['shadowLg', '--app-shadow-2'],
];

/** The density multiplier the app may set (themeVars.ts DENSITY_MULT), as the unit it scales. */
function spaceUnit(raw: string): string | null {
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n <= 0) return null;
    return `${Math.round(4 * Math.min(2, Math.max(0.5, n)) * 100) / 100}px`;
}

/** The channels of an `rgb(r, g, b)` / `rgba(r, g, b, a)` value, or null for any other notation. */
function rgbChannels(color: string): [number, number, number] | null {
    const open = color.indexOf('(');
    if (!color.startsWith('rgb') || open === -1 || !color.endsWith(')')) return null;
    const parts = color.slice(open + 1, -1).split(',').map((part) => Number(part.trim()));
    if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
    return [parts[0], parts[1], parts[2]];
}

/** Dark when the ground is: an explicit app appearance wins, else the ground's own brightness. */
function appearanceOf(host: HTMLElement, background: string): 'light' | 'dark' {
    const stamped = host.closest('[data-app-appearance]')?.getAttribute('data-app-appearance');
    if (stamped === 'light' || stamped === 'dark') return stamped;
    const rgb = rgbChannels(background);
    if (!rgb) return 'light';
    return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 < 0.5 ? 'dark' : 'light';
}

/**
 * The window whose stylesheets style `el`: a block in the device preview sits in a frame's
 * document, whose rules the outer window does not apply.
 */
function viewOf(el: Element): Window {
    return el.ownerDocument.defaultView ?? window;
}

/** The first of `names` the page defines where the probe sits, as the browser resolves it (a plain colour). */
function resolveColor(probe: HTMLElement, names: readonly string[], styles: CSSStyleDeclaration): string | null {
    for (const name of names) {
        const raw = styles.getPropertyValue(name).trim();
        if (!raw) continue;
        probe.style.color = `var(${name})`;
        const resolved = viewOf(probe).getComputedStyle(probe).color || raw;
        // A value that is still a reference means nothing inside the frame: the fallback stands in.
        return resolved.includes('var(') ? null : resolved;
    }
    return null;
}

/** A shadow variable as the browser resolves it at the probe (its colours made plain), or null. */
function resolveShadow(probe: HTMLElement, name: string, styles: CSSStyleDeclaration): string | null {
    const raw = styles.getPropertyValue(name).trim();
    if (!raw) return null;
    probe.style.boxShadow = `var(${name})`;
    const resolved = viewOf(probe).getComputedStyle(probe).boxShadow || raw;
    return resolved.includes('var(') ? null : resolved;
}

/** A font stack variable as written (a list of names; one that still refers to another variable is unusable), or null. */
function plainStack(styles: CSSStyleDeclaration, name: string): string | null {
    const raw = styles.getPropertyValue(name).trim();
    return raw && !raw.includes('var(') ? raw : null;
}

/** The look at `host`. Total: never throws, and every key holds a usable CSS value. */
export function resolveBlockTheme(host: HTMLElement | null): BlockTheme {
    if (!host || typeof window === 'undefined') return FALLBACK_THEME;
    try {
        const styles = viewOf(host).getComputedStyle(host);
        const probe = host.ownerDocument.createElement('span');
        probe.hidden = true;
        host.appendChild(probe);
        const theme: BlockTheme = { ...FALLBACK_THEME };
        for (const [key, names] of COLOR_SOURCES) theme[key] = resolveColor(probe, names, styles) || FALLBACK_THEME[key];
        for (const [key, name] of SHADOW_SOURCES) theme[key] = resolveShadow(probe, name, styles) || FALLBACK_THEME[key];
        probe.remove();
        const radius = styles.getPropertyValue('--app-radius').trim();
        theme.radius = radius && !radius.includes('var(') ? radius : FALLBACK_THEME.radius;
        theme.space = spaceUnit(styles.getPropertyValue('--app-space').trim()) || FALLBACK_THEME.space;
        theme.font = styles.fontFamily || FALLBACK_THEME.font;
        theme.fontHeading = plainStack(styles, '--app-font-heading') || theme.font;
        theme.appearance = appearanceOf(host, theme.background);
        return theme;
    } catch {
        return FALLBACK_THEME;
    }
}

const FRAME_PREFIX = '--bf-';

/**
 * The custom properties the frame document sets from the look (shared/blockTemplate/frame.mjs
 * writes them into the frame's `:root`), each with the key of the look it holds. A block's
 * stylesheet reads these; the page's own variables do not reach the frame.
 */
export const FRAME_VARIABLES: ReadonlyArray<[Exclude<keyof BlockTheme, 'appearance'>, string]> = [
    ['primary', '--bf-primary'],
    ['primaryContrast', '--bf-primary-contrast'],
    ['primarySoft', '--bf-primary-soft'],
    ['accent', '--bf-accent'],
    ['background', '--bf-background'],
    ['surface', '--bf-surface'],
    ['text', '--bf-text'],
    ['textMuted', '--bf-text-muted'],
    ['border', '--bf-border'],
    ['success', '--bf-success'],
    ['warning', '--bf-warning'],
    ['danger', '--bf-danger'],
    ['shadow', '--bf-shadow'],
    ['shadowLg', '--bf-shadow-lg'],
    ['radius', '--bf-radius'],
    ['space', '--bf-space'],
    ['font', '--bf-font'],
    ['fontHeading', '--bf-font-heading'],
];

/** The look as the frame's `--bf-<name>` variables, by `<name>` (shared/blockTemplate/frame.mjs writes and filters them). */
export function themeVariablesOf(theme: BlockTheme): Record<string, string> {
    return Object.fromEntries(FRAME_VARIABLES.map(([key, name]) => [name.slice(FRAME_PREFIX.length), theme[key]]));
}
