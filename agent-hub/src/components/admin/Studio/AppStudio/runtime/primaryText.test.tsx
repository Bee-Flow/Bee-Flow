import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import AppButton from './components/AppButton';
import AppHeading from './components/AppHeading';
import { PRIMARY_TEXT, ROLE_COLORS } from './styleResolver.constants';
import { resolveNodeStyle, roleTextColor } from './styleResolver';
import type { AppNode } from '../inspector/appDefinition';

// The app primary as TEXT goes through --app-primary-text, which app-tokens.css lifts on a dark ground;
// solid fills keep the real primary.

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.resolve(here, file), 'utf8');

const node = (type: string, props: Record<string, unknown>, style: Record<string, unknown> = {}) =>
    ({ id: 'cmp_x', type, visible: true, props, style }) as unknown as AppNode<Record<string, unknown>>;

const buttonColour = (variant: string) => {
    const { container } = render(<AppButton node={node('button', { label: 'Go', variant })} />);
    return (container.querySelector('button') as HTMLElement).style;
};

describe('the primary as text', () => {
    it('ghost, outline, soft and link buttons read the text variable; the primary fill keeps the real primary', () => {
        for (const variant of ['ghost', 'outline', 'soft', 'link']) expect(buttonColour(variant).color, variant).toBe(PRIMARY_TEXT);
        expect(buttonColour('primary').background).toContain('var(--app-primary)');
        expect(buttonColour('primary').color).not.toContain('app-primary-text');
        // The outline's edge is not text.
        expect(buttonColour('outline').border).toContain('var(--app-primary)');
    });

    it('a tinted heading, the colour knob and the primary tone read the text variable', () => {
        const { container } = render(<AppHeading node={node('heading', { text: 'Title', level: 2, accent: 'tinted' })} />);
        expect((container.querySelector('h2') as HTMLElement).style.color).toBe(PRIMARY_TEXT);
        expect(resolveNodeStyle(node('text', {}, { color: 'primary' })).style.color).toBe(PRIMARY_TEXT);
        expect(roleTextColor('primary')).toBe(PRIMARY_TEXT);
        // A fill drawn from the role colour is not text.
        expect(ROLE_COLORS.primary).toBe('var(--app-primary)');
    });

    it('falls back to the primary itself where the variable does not exist', () => {
        expect(PRIMARY_TEXT).toBe('var(--app-primary-text, var(--app-primary))');
    });
});

describe('--app-primary-text in the stylesheets', () => {
    const rulesOf = (css: string) => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.appendChild(style);
        const rules = Array.from(style.sheet?.cssRules || []).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
        style.remove();
        return rules;
    };
    afterEach(() => { document.body.innerHTML = ''; });

    it('is declared on every scope that can carry its own primary: shell, screen root, sections', () => {
        const declaring = rulesOf(read('./app-tokens.css')).find((r) => r.style.getPropertyValue('--app-primary-text'));
        expect(declaring).toBeTruthy();
        for (const scope of ['.app-shell', '.app-runtime', '.app-grid']) expect(declaring!.selectorText.split(',').map((s) => s.trim())).toContain(scope);
        const value = declaring!.style.getPropertyValue('--app-primary-text');
        // Light keeps the primary; dark mixes it towards white, by a lift a palette or a band can zero.
        expect(value).toContain('light-dark(var(--app-primary)');
        expect(value).toContain('white var(--app-primary-lift');
    });

    it('does not lift the colours of design.dark or of a band', () => {
        const palette = rulesOf(read('./css/themeScope.css')).filter((r) => r.style.getPropertyValue('--app-primary-lift'));
        expect(palette.length).toBeGreaterThan(0);
        for (const rule of palette) expect(rule.style.getPropertyValue('--app-primary-lift')).toBe('0%');
        const band = rulesOf(read('./css/bands.css')).find((r) => r.selectorText === '.app-band');
        expect(band?.style.getPropertyValue('--app-primary-lift')).toBe('0%');
    });
});
