import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterChip } from './FilterChip';

describe('ui/FilterChip', () => {
    it('is a pressed-or-not toggle that reports the next state', async () => {
        const onChange = vi.fn();
        const { rerender } = render(<FilterChip label="Mine" selected={false} onChange={onChange} />);
        const chip = screen.getByRole('button', { name: 'Mine' });
        expect(chip).toHaveAttribute('aria-pressed', 'false');
        await userEvent.click(chip);
        expect(onChange).toHaveBeenCalledWith(true);

        rerender(<FilterChip label="Mine" selected onChange={onChange} />);
        expect(screen.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('is fully round and 28 high, unlike a tag', () => {
        render(<FilterChip label="Shared with me" selected={false} onChange={() => {}} />);
        const cls = screen.getByRole('button').className;
        expect(cls).toContain('rounded-full');
        expect(cls).toContain('h-[var(--ui-height-control-sm)]');
    });
});
