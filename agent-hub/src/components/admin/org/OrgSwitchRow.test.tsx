import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OrgSwitchRow from './OrgSwitchRow';

describe('OrgSwitchRow', () => {
    it('names the switch by its label and switches once from the words or the switch', async () => {
        const onChange = vi.fn();
        render(<OrgSwitchRow label="Memory" description="Chats remember facts" checked onChange={onChange} data-testid="org-memory" />);
        const toggle = screen.getByRole('switch', { name: 'Memory' });
        expect(toggle).toHaveAttribute('data-testid', 'org-memory');
        await userEvent.click(screen.getByText('Memory'));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenLastCalledWith(false);
        await userEvent.click(toggle);
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('does nothing while disabled', async () => {
        const onChange = vi.fn();
        render(<OrgSwitchRow label="Memory" checked={false} onChange={onChange} disabled />);
        await userEvent.click(screen.getByText('Memory'));
        expect(onChange).not.toHaveBeenCalled();
    });
});
