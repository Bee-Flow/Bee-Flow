import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Disclosure from './Disclosure';

/**
 * In a narrow column (the App Studio inspector is 320px) the title keeps its room and the hint
 * gives way: the hint used to be the part that could not shrink, so the heading was cut to "LAYO…".
 */
describe('Disclosure', () => {
    it('lets a long hint shrink before the title, and keeps the whole hint as a tooltip', () => {
        render(<Disclosure title="Layout" hint="Columns, tablet and phone">body</Disclosure>);
        const title = screen.getByText('Layout');
        const hint = screen.getByText('Columns, tablet and phone');
        expect(title.className).toMatch(/\bshrink-0\b/);
        expect(title.className).not.toMatch(/\bflex-1\b/);
        expect(hint.className).toMatch(/\bmin-w-0\b/);
        expect(hint.className).toMatch(/\btruncate\b/);
        expect(hint).toHaveAttribute('title', 'Columns, tablet and phone');
    });
});
