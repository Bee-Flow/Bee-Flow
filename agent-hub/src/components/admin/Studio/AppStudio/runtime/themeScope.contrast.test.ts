// The app's theme rules under the two spellings of high contrast: the legacy `data-theme="high-contrast"`
// and what applyTheme.ts writes today, `data-contrast="high"` over a light or dark theme. The stylesheets
// are parsed by the CSSOM and matched rule by rule, because jsdom keeps custom properties out of
// getComputedStyle.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.resolve(here, file), 'utf8');
const appTokens = read('./app-tokens.css');
const themeScope = read('./css/themeScope.css');
const bands = read('./css/bands.css');

interface Host { theme?: string; contrast?: boolean }
const HOSTS: Array<[string, Host]> = [
    ['light', { theme: 'light' }],
    ['dark', { theme: 'dark' }],
    ['legacy high-contrast', { theme: 'high-contrast' }],
    ['light + high contrast', { theme: 'light', contrast: true }],
    ['dark + high contrast', { theme: 'dark', contrast: true }],
];

function setHost({ theme, contrast }: Host) {
    const html = document.documentElement;
    if (theme) html.setAttribute('data-theme', theme);
    else html.removeAttribute('data-theme');
    if (contrast) html.setAttribute('data-contrast', 'high');
    else html.removeAttribute('data-contrast');
}

/** The value of `prop` that `css` gives a root with these classes and attributes ('' when no rule declares it). */
function declared(css: string, prop: string, classes: string, attrs: Record<string, string> = {}, wrap?: string): string {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    const root = document.createElement('div');
    root.className = classes;
    for (const [name, value] of Object.entries(attrs)) root.setAttribute(name, value);
    const holder = document.createElement('div');
    holder.className = wrap ?? '';
    holder.appendChild(root);
    document.body.appendChild(holder);
    try {
        let value = '';
        for (const rule of Array.from(style.sheet?.cssRules || [])) {
            if (!(rule instanceof CSSStyleRule) || !root.matches(rule.selectorText)) continue;
            const v = rule.style.getPropertyValue(prop).trim();
            if (v) value = v;
        }
        return value;
    } finally {
        holder.remove();
        style.remove();
    }
}

const isHighContrast = (host: Host) => host.theme === 'high-contrast' || !!host.contrast;

describe('app theme rules under high contrast', () => {
    afterEach(() => setHost({}));

    it('a pinned appearance keeps its hard-coded greys out of every high-contrast host', () => {
        for (const [name, host] of HOSTS) {
            setHost(host);
            for (const appearance of ['dark', 'light']) {
                const value = declared(appTokens, '--bg-primary', 'app-runtime', { 'data-app-appearance': appearance });
                expect(value === '', `${name} ${appearance}`).toBe(isHighContrast(host));
            }
        }
    });

    it('the dark palette of design.dark swaps in on a dark host or dark app, never under high contrast', () => {
        for (const [name, host] of HOSTS) {
            setHost(host);
            const on = declared(themeScope, '--app-primary', 'app-dark-palette--on');
            const auto = declared(themeScope, '--app-primary', 'app-dark-palette--auto');
            expect(on !== '', `${name} on`).toBe(!isHighContrast(host));
            expect(auto !== '', `${name} auto`).toBe(host.theme === 'dark' && !isHighContrast(host));
        }
    });

    it('elevation turns into rings under both spellings', () => {
        for (const [name, host] of HOSTS) {
            setHost(host);
            const ring = declared(appTokens, '--app-shadow-1', 'app-runtime');
            expect(ring.startsWith('0 0 0 1px'), name).toBe(isHighContrast(host));
        }
    });

    it('the borders inside a band are the full ink under both spellings', () => {
        for (const [name, host] of HOSTS) {
            setHost(host);
            const border = declared(bands, '--border-default', '', {}, 'app-band');
            expect(border === 'var(--app-band-on)', name).toBe(isHighContrast(host));
        }
    });
});

describe('dashboard ground', () => {
    it('keeps the theme canvas on a dashboard screen of a soft or elevated app', () => {
        for (const surface of ['soft', 'elevated']) {
            const ground = declared(appTokens, 'background', `app-design--surface-${surface} app-runtime`, { 'data-app-screen-kind': 'dashboard' });
            expect(ground).toBe('var(--app-canvas, var(--bg-secondary))');
        }
    });
});
