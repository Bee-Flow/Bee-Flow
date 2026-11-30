import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Tag } from './Tag';

describe('ui/Tag', () => {
    it('shows its label, is not a control and has the small radius', () => {
        render(<Tag label="klant" />);
        const tag = screen.getByText('klant').parentElement as HTMLElement;
        expect(screen.queryByRole('button')).toBeNull();
        expect(tag.className).toContain('rounded-[var(--ui-radius-sm)]');
        expect(tag.className).not.toContain('rounded-full');
    });
});
