import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TaskCheckbox, TaskCheckMark } from './TaskCheckbox';

describe('ui/TaskCheckbox', () => {
    it('is a real, round checkbox that reports the next state', async () => {
        const onChange = vi.fn();
        render(<TaskCheckbox checked={false} onChange={onChange} label='Mark "Call" as done' />);
        const box = screen.getByRole('checkbox', { name: 'Mark "Call" as done' });
        expect(box.className).toContain('rounded-full');
        await userEvent.click(box);
        expect(onChange).toHaveBeenCalledWith(true);
    });

    it('is one text line high, so it centres on the first line of the title beside it', () => {
        render(<TaskCheckbox checked onChange={() => {}} label="x" />);
        expect(screen.getByRole('checkbox').parentElement?.className).toContain('h-[1lh]');
    });

    it('has a picture-only twin in the same ring', () => {
        const { container } = render(<TaskCheckMark done={false} />);
        expect(container.querySelector('[data-task-check-mark]')?.className).toContain('rounded-full');
    });
});
