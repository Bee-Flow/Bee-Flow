import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CountBadge, shownCount } from './CountBadge';
import { Tabs } from './Tabs';

describe('ui/CountBadge', () => {
    it('shows a positive count after a space, in the label size, without a fill, a border or brackets', () => {
        render(<button type="button">Tasks<CountBadge count={3} testId="n" /></button>);
        expect(screen.getByRole('button')).toHaveTextContent(/^Tasks 3$/);
        const cls = screen.getByTestId('n').className;
        expect(cls).not.toMatch(/\bbg-|border|text-\[length|text-\[1\dpx\]/);
    });

    it('shows nothing for zero or an unknown count', () => {
        expect(shownCount(0)).toBeNull();
        expect(shownCount(undefined)).toBeNull();
        expect(shownCount(Number.NaN)).toBeNull();
        expect(shownCount(2.6)).toBe(2);
    });

    it('is the count of a tab', () => {
        render(<Tabs idPrefix="x" label="Places" value="a" onChange={() => {}} items={[{ id: 'a', label: 'Projects' }, { id: 'b', label: 'My tasks', count: 2 }]} />);
        expect(screen.getByRole('tab', { name: 'My tasks 2' }).querySelector('[data-count-badge]')).not.toBeNull();
    });
});
