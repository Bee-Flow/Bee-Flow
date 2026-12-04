import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FilterTabs } from './FilterTabs';

describe('ui/FilterTabs', () => {
    it('is a row of filter chips with one pressed, each with its count, reporting the chosen one', async () => {
        const onChange = vi.fn();
        render(<FilterTabs label="Status" value="pending" onChange={onChange}
            options={[{ id: 'pending', label: 'Waiting' }, { id: 'approved', label: 'Approved', count: 2 }]} />);
        const group = screen.getByRole('group', { name: 'Status' });
        expect(group.querySelectorAll('[data-filter-chip]')).toHaveLength(2);
        expect(screen.getByRole('button', { name: 'Waiting' })).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(screen.getByRole('button', { name: 'Approved 2' }));
        expect(onChange).toHaveBeenCalledWith('approved');
    });
});
