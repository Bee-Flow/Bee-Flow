// design.surface soft / elevated / flat: exactly one surface is painted. The default card's grid cell is
// the surface (.app-surface), so the card root inside it must paint nothing; a root whose cell paints none
// (a stat tile) keeps the design's surface. The stylesheet is matched rule by rule against the DOM the
// runtime produces (jsdom does not cascade it into getComputedStyle).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appTokens = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), './app-tokens.css'), 'utf8');

/** What the rules of app-tokens.css paint on the node with this selector inside `markup`. */
function paintOf(surface: string, markup: string, selector: string): Record<string, string> {
    const style = document.createElement('style');
    style.textContent = appTokens;
    document.head.appendChild(style);
    const host = document.createElement('div');
    host.className = `app-runtime app-design--surface-${surface}`;
    host.innerHTML = markup;
    document.body.appendChild(host);
    try {
        const target = host.querySelector(selector) as HTMLElement;
        const painted: Record<string, string> = {};
        for (const rule of Array.from(style.sheet?.cssRules || [])) {
            if (!(rule instanceof CSSStyleRule) || !target.matches(rule.selectorText)) continue;
            for (const prop of ['background', 'padding', 'box-shadow']) {
                const value = rule.style.getPropertyValue(prop).trim();
                if (value) painted[prop] = value;
            }
        }
        return painted;
    } finally {
        host.remove();
        style.remove();
    }
}

// The run view: the card root is the direct child of its cell. The editor canvas has one wrapper between them.
const card = (cell: string, rootClass = 'app-card flex flex-col') => `<div class="${cell}"><div class="${rootClass}"></div></div>`;
const wrapped = (cell: string, rootClass = 'app-card') => `<div class="${cell}"><div><div class="${rootClass}"></div></div></div>`;

describe('design.surface paints one surface', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it.each(['soft', 'elevated', 'flat'])('%s: the root of a card whose cell is the surface paints nothing', (surface) => {
        expect(paintOf(surface, card('app-node app-surface'), '.app-card')).toEqual({});
        expect(paintOf(surface, wrapped('app-node app-surface'), '.app-card')).toEqual({});
    });

    it.each(['soft', 'elevated', 'flat'])('%s: a card with a look or variant is left to that look', (surface) => {
        for (const rootClass of ['app-card app-card--flat', 'app-card app-card--outlined', 'app-card app-card--raised']) {
            expect(paintOf(surface, card('app-node app-surface', rootClass), '.app-card')).toEqual({});
            expect(paintOf(surface, card('app-node', rootClass), '.app-card')).toEqual({});
        }
    });

    it('a root whose cell paints no surface keeps the design surface', () => {
        expect(paintOf('soft', card('app-node', 'app-stat'), '.app-stat')['background']).toBe('var(--bg-card)');
        expect(paintOf('elevated', card('app-node'), '.app-card')['box-shadow']).toBe('var(--app-shadow-2)');
        expect(paintOf('flat', wrapped('app-node'), '.app-card')['background']).toBe('var(--bg-secondary)');
    });

    it('a stat on a cell that is itself the surface does not paint a second one', () => {
        expect(paintOf('soft', card('app-node app-surface', 'app-stat'), '.app-stat')).toEqual({});
    });
});
