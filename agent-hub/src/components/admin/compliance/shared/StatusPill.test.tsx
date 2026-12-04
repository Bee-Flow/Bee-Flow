import { render, screen } from '@testing-library/react';
import { TriangleAlert } from 'lucide-react';
import { describe, it, expect } from 'vitest';
import StatusPill from './StatusPill';
import type { ComponentProps } from 'react';
import { stub, malformed } from '@/test/mocks';

describe('StatusPill — the soft tone as the fill, the tone ink as the text', () => {
    it.each([
        ['success', 'bg-[var(--ui-success-soft)]', 'text-[var(--ui-success)]'],
        ['warning', 'bg-[var(--ui-warning-soft)]', 'text-[var(--ui-warning)]'],
        ['error', 'bg-[var(--ui-danger-soft)]', 'text-[var(--ui-danger)]'],
    ])('%s: soft fill, ink text, no border', (tone, fill, ink) => {
        render(<StatusPill tone={stub<ComponentProps<typeof StatusPill>['tone']>(tone)}>7 open</StatusPill>);
        const pill = screen.getByTestId('status-pill');
        expect(pill.className).toContain(fill);
        expect(pill.className).toContain(ink);
        expect(pill.className).not.toMatch(/\bborder\b/);
        expect(pill).toHaveAttribute('data-tone', tone);
        expect(pill).toHaveTextContent('7 open');
    });

    it('neutral (and the default, and an unknown tone) = the subtle fill + muted text', () => {
        const { rerender } = render(<StatusPill>nothing to say</StatusPill>);
        let pill = screen.getByTestId('status-pill');
        expect(pill.className).toContain('bg-[var(--ui-bg-subtle)]');
        expect(pill.className).toContain('text-[var(--ui-text-muted)]');
        expect(pill).toHaveAttribute('data-tone', 'neutral');
        rerender(<StatusPill tone={malformed<ComponentProps<typeof StatusPill>['tone']>('lilac')}>x</StatusPill>);
        pill = screen.getByTestId('status-pill');
        expect(pill).toHaveAttribute('data-tone', 'neutral');
    });

    it('the recipe: inline-flex, 12 px medium, a pill', () => {
        render(<StatusPill tone="warning">x</StatusPill>);
        const cls = screen.getByTestId('status-pill').className;
        for (const c of ['inline-flex', 'items-center', 'gap-1.5', 'text-[length:var(--ui-text-xs)]', 'font-medium', 'px-2', 'py-0.5', 'rounded-full']) {
            expect(cls).toContain(c);
        }
    });

    it('icon: a lucide component is drawn at 12 px, a ready element is used as-is, className/title/testId pass through', () => {
        const { rerender } = render(<StatusPill tone="warning" icon={TriangleAlert} className="ml-2" title="hint" testId="hdr-pill">x</StatusPill>);
        const pill = screen.getByTestId('hdr-pill');
        expect(pill.querySelector('svg')!.getAttribute('class')).toContain('size-3');
        expect(pill.className).toContain('ml-2');
        expect(pill).toHaveAttribute('title', 'hint');
        rerender(<StatusPill icon={<i data-testid="custom-glyph" />}>x</StatusPill>);
        expect(screen.getByTestId('custom-glyph')).toBeInTheDocument();
        rerender(<StatusPill>x</StatusPill>);
        expect(screen.getByTestId('status-pill').querySelector('svg')).toBeNull();
    });
});
