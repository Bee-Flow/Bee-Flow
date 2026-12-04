import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AppText from './AppText';
import { resolveNodeStyle } from '../styleResolver';
import type { AppNode } from '../../inspector/appDefinition';

const textNode = (props: Record<string, unknown> = {}, style: Record<string, unknown> = {}) =>
    ({ id: 'cmp_t', type: 'text', visible: true, props: { text: 'Hello', ...props }, style }) as unknown as AppNode<{ text?: string; muted?: boolean }>;

const paragraph = (node: AppNode<{ text?: string; muted?: boolean }>) => render(<AppText node={node} />).container.querySelector('p') as HTMLElement;

describe('AppText size', () => {
    it('keeps the 14px base of a node without a size (the default rendering)', () => {
        const p = paragraph(textNode());
        expect(p.className).toBe('text-sm leading-relaxed break-words bfa-text__root');
        expect(p.getAttribute('style')).toBeNull();
        expect(paragraph(textNode({}, { size: 'md' })).className).toContain('text-sm');
    });

    it('lets the cell decide for sm and lg, whose em size would lose to a rem class on the paragraph', () => {
        for (const size of ['sm', 'lg']) {
            const node = textNode({}, { size });
            expect(paragraph(node).className).not.toContain('text-sm');
            expect(resolveNodeStyle(node).style.fontSize).toBe(size === 'sm' ? '0.875em' : '1.125em');
        }
    });
});

describe('AppText muted', () => {
    it('greys the text when no colour is set', () => {
        expect(paragraph(textNode({ muted: true })).style.color).toBe('var(--text-secondary)');
    });

    it('yields to the colour knob', () => {
        for (const color of ['danger', '#0F766E']) {
            expect(paragraph(textNode({ muted: true }, { color })).getAttribute('style')).toBeNull();
        }
    });

    it('still greys the text when the colour knob names nothing', () => {
        expect(paragraph(textNode({ muted: true }, { color: 'nonsense' })).style.color).toBe('var(--text-secondary)');
    });
});
