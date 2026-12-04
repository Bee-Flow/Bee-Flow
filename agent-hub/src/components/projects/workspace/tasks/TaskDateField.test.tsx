import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TaskDateField from './TaskDateField';
import { todayKey } from './taskText';

function renderField(value = '', over: Partial<Parameters<typeof TaskDateField>[0]> = {}) {
    const onChange = vi.fn();
    render(<TaskDateField id="due" label="Due" emptyText="No due date" value={value} onChange={onChange} disabled={false} {...over} />);
    return { onChange, user: userEvent.setup() };
}

describe('TaskDateField', () => {
    it('saves the day that is picked in its own calendar, and closes', async () => {
        const { onChange, user } = renderField('2026-12-04');
        await user.click(screen.getByRole('button', { name: /^Due:/ }));
        const calendar = within(screen.getByRole('dialog', { name: 'Due' }));
        // The week starts on Monday.
        expect(calendar.getAllByRole('columnheader')[0]).toHaveAttribute('abbr', 'Monday');
        await user.click(calendar.getByRole('button', { name: /17 December 2026/ }));
        expect(onChange).toHaveBeenCalledWith('2026-12-17');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('sets today with Today and empties the date with Clear', async () => {
        const { onChange, user } = renderField('2020-01-06');
        await user.click(screen.getByRole('button', { name: /^Due:/ }));
        await user.click(screen.getByRole('button', { name: 'Today' }));
        expect(onChange).toHaveBeenLastCalledWith(todayKey());
        await user.click(screen.getByRole('button', { name: /^Due:/ }));
        await user.click(screen.getByRole('button', { name: 'Clear' }));
        expect(onChange).toHaveBeenLastCalledWith('');
    });

    it('goes to another month, and does not offer a day outside the allowed range', async () => {
        const { onChange, user } = renderField('2026-12-04', { min: '2026-12-10' });
        await user.click(screen.getByRole('button', { name: /^Due:/ }));
        expect(screen.getByRole('button', { name: / 4 December 2026/ })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await user.click(screen.getByRole('button', { name: /15 January 2027/ }));
        expect(onChange).toHaveBeenCalledWith('2027-01-15');
    });
});
