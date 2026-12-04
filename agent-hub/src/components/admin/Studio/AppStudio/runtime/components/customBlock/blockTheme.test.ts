import { describe, expect, it } from 'vitest';
import { buildFrameDocument, FRAME_THEME_KEYS, themeVariables } from '@shared/blockTemplate/index.mjs';
import { FALLBACK_THEME, FRAME_VARIABLES, resolveBlockTheme, themeVariablesOf } from './blockTheme';

// A shadow as the browser resolves an app's --app-shadow-1: it passes the frame's value filter whole.
const SHADOW = 'rgba(15, 20, 30, 0.06) 0px 1px 2px 0px';

/** A host inside an app root that carries `vars`, as the app shell writes them. */
function hostIn(vars: Record<string, string>, appearance?: 'light' | 'dark') {
    const root = document.createElement('div');
    if (appearance) root.setAttribute('data-app-appearance', appearance);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    const host = document.createElement('div');
    root.appendChild(host);
    document.body.appendChild(root);
    return { host, done: () => root.remove() };
}

describe('blockTheme', () => {
    it('writes exactly the variables the shared frame allows, each once', () => {
        const names = FRAME_VARIABLES.map(([, name]) => name.slice('--bf-'.length));
        expect([...names].sort()).toEqual([...FRAME_THEME_KEYS].sort());
        const written = themeVariables(themeVariablesOf(FALLBACK_THEME));
        for (const name of names) expect(written).toContain(`--bf-${name}:`);
    });

    it('is total: no host, or a host in a page without app tokens, gives usable values for every key', () => {
        expect(resolveBlockTheme(null)).toBe(FALLBACK_THEME);
        const { host, done } = hostIn({});
        const theme = resolveBlockTheme(host);
        for (const [key] of FRAME_VARIABLES) expect(theme[key]).toBeTruthy();
        done();
    });

    it('reads the density as a spacing unit and the heading role as its own stack, with the body font behind it', () => {
        const compact = hostIn({ '--app-space': '0.75', '--app-font-heading': `'Fraunces', Georgia, serif` }, 'dark');
        const theme = resolveBlockTheme(compact.host);
        expect(theme.space).toBe('3px');
        expect(theme.fontHeading).toBe(`'Fraunces', Georgia, serif`);
        expect(theme.appearance).toBe('dark');
        compact.done();

        const plain = hostIn({ '--app-space': 'lots', '--app-font-heading': 'var(--other)' });
        const other = resolveBlockTheme(plain.host);
        expect(other.space).toBe(FALLBACK_THEME.space);
        expect(other.fontHeading).toBe(other.font);
        plain.done();
    });

    it('hands a custom_block frame the new variables too, as plain values in its :root', () => {
        const doc = buildFrameDocument({ body: '<p>a</p>', theme: themeVariablesOf({ ...FALLBACK_THEME, fontHeading: `"Fraunces", serif` }) });
        expect(buildFrameDocument({ body: '', theme: themeVariablesOf({ ...FALLBACK_THEME, shadowLg: SHADOW }) })).toContain(`--bf-shadow-lg:${SHADOW};`);
        expect(doc).toContain('--bf-primary-soft:color-mix(in srgb, #0F766E 10%, transparent);');
        expect(doc).toContain('--bf-success:#059669;');
        expect(doc).toContain('--bf-shadow:none;');
        expect(doc).toContain('--bf-font-heading:Fraunces, serif;');
        expect(doc).toContain('--bf-space:4px;');
    });
});
