import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import MemoryRetentionControls from './MemoryRetentionControls';

it('requires a valid window and explicit confirmation for deletion', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<MemoryRetentionControls settings={{ default_retention_days: 30 }} canManage save={save} />);
    await user.click(screen.getByRole('switch'));
    const submit = screen.getByRole('button', { name: 'Save memory retention' });
    expect(submit).toBeDisabled();
    const window = screen.getByRole('spinbutton');
    await user.clear(window);
    await user.type(window, '60');
    await user.click(submit);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('after 60 days');
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm deletion policy' }));
    expect(save).toHaveBeenCalledWith({
        memory_retention_enabled: true, default_retention_days: 60, confirm_memory_retention: true,
    });
});

it('does not expose retention editing to delegated readers', () => {
    render(<MemoryRetentionControls settings={{ default_retention_days: 90, memory_retention_enabled: true }} canManage={false} save={vi.fn()} />);
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.getByText(/eligible for deletion after 90 days/)).toBeVisible();
});
