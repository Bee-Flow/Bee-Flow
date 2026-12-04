import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SwitchRow from './SwitchRow';

describe('SwitchRow', () => {
    it('names the switch by its label and switches once from the words or the switch', async () => {
        const onChange = vi.fn();
        render(<SwitchRow label="Allow uploads" description="Members may attach files" checked={false} onChange={onChange} />);
        const toggle = screen.getByRole('switch', { name: 'Allow uploads' });
        await userEvent.click(screen.getByText('Allow uploads'));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenLastCalledWith(true);
        await userEvent.click(toggle);
        expect(onChange).toHaveBeenCalledTimes(2);
        await userEvent.click(screen.getByText('Members may attach files'));
        expect(onChange).toHaveBeenCalledTimes(3);
    });

    it('does nothing while disabled', async () => {
        const onChange = vi.fn();
        render(<SwitchRow label="Allow uploads" checked onChange={onChange} disabled />);
        await userEvent.click(screen.getByText('Allow uploads'));
        await userEvent.click(screen.getByRole('switch', { name: 'Allow uploads' }));
        expect(onChange).not.toHaveBeenCalled();
    });
});
