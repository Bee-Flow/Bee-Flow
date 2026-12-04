import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import AppStat from './components/AppStat';
import type { AppNode } from '../inspector/appDefinition';
import type { ReactNode } from 'react';

// design.accentEdge 'none' on a stat tile: the tile as AppStat renders it, matched against look.css
// (jsdom keeps !important rules out of getComputedStyle, so the rules are matched here).
const lookCss = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), './css/look.css'), 'utf8');

const statNode = (look: string) =>
    ({ id: 'cmp_s', type: 'stat', visible: true, props: { label: 'Open', look, value: { literal: 3 } }, style: {} }) as unknown as AppNode<Record<string, unknown>>;

function renderStat(look: string, wrapper: (n: ReactNode) => ReactNode): HTMLElement {
    const { container } = render(<>{wrapper(<AppStat node={statNode(look)} />)}</>);
    return container.querySelector('.app-stat') as HTMLElement;
}

/** The !important border-left declarations the stylesheet puts on the stat, by the rules that match it. */
function importantLeftBorder(stat: HTMLElement): string {
    const style = document.createElement('style');
    style.textContent = lookCss;
    document.head.appendChild(style);
    try {
        let value = '';
        for (const rule of Array.from(style.sheet?.cssRules || [])) {
            if (!(rule instanceof CSSStyleRule) || !stat.matches(rule.selectorText)) continue;
            for (const prop of ['border-left', 'border-left-width']) {
                if (rule.style.getPropertyPriority(prop) === 'important') value = rule.style.getPropertyValue(prop);
            }
        }
        return value;
    } finally {
        style.remove();
    }
}

describe('accentEdge none on a stat tile', () => {
    const inEdgeNone = (n: ReactNode) => <div className="app-design--edge-none">{n}</div>;

    it('takes the primary bar off a stat of look accent, keeping its hairline frame', () => {
        const stat = renderStat('accent', inEdgeNone);
        expect(stat.style.borderLeft).toContain('3px');
        expect(importantLeftBorder(stat)).toContain('1px solid');
    });

    it('leaves a plain stat, and an app that kept the bar, alone', () => {
        expect(importantLeftBorder(renderStat('tile', inEdgeNone))).toBe('');
        expect(importantLeftBorder(renderStat('accent', (n) => <div>{n}</div>))).toBe('');
    });
});
