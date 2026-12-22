import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ManagePolicyButton, PolicyLock, PolicyReview, PolicyStatus, PolicyToggle } from './PolicyControls';

function Example({ onConfirm, busy = false }: { onConfirm: () => void; busy?: boolean }) {
    const [enabled, setEnabled] = useState(true);
    const [open, setOpen] = useState(false);
    return (
        <>
            <PolicyStatus enabled label="Checks on">
                <ManagePolicyButton onClick={() => setOpen(true)} />
            </PolicyStatus>
            <PolicyToggle title="Run checks" description="Checks run every day." checked={enabled} onChange={setEnabled} />
            <PolicyLock title="Additional frameworks" />
            <PolicyReview open={open} title="Pause checks?" organisation="Meridian" changes={['Pause all framework checks']}
                onCancel={() => setOpen(false)} onConfirm={onConfirm} confirmLabel="Pause checks" danger busy={busy}>
                Deadlines still apply.
            </PolicyReview>
        </>
    );
}

describe('Organisation policy controls', () => {
    it('names the switch and its consequence, and leaves published status separate from edits', async () => {
        const user = userEvent.setup();
        render(<Example onConfirm={vi.fn()} />);
        const toggle = screen.getByRole('switch', { name: 'Run checks' });
        expect(toggle).toHaveAccessibleDescription('Checks run every day.');
        expect(toggle).toBeChecked();
        await user.click(screen.getByText('Checks run every day.'));
        expect(toggle).not.toBeChecked();
        expect(screen.getByRole('status')).toHaveTextContent('Checks on');
        toggle.focus();
        await user.keyboard(' ');
        expect(toggle).toBeChecked();
        expect(screen.getAllByRole('switch')).toHaveLength(1);
        expect(screen.getByText('Not included in this plan')).toBeVisible();
    });

    it('shows the organisation and impact, returns focus on cancel and confirms only once', async () => {
        const user = userEvent.setup();
        const confirm = vi.fn();
        render(<Example onConfirm={confirm} />);
        const trigger = screen.getByRole('button', { name: 'Manage settings' });
        await user.click(trigger);
        const review = screen.getByRole('alertdialog', { name: 'Pause checks?' });
        expect(review).toHaveTextContent('Meridian');
        expect(review).toHaveTextContent('Deadlines still apply.');
        expect(within(review).getByRole('listitem')).toHaveTextContent('Pause all framework checks');
        await user.keyboard('{Escape}');
        expect(trigger).toHaveFocus();
        expect(confirm).not.toHaveBeenCalled();
        await user.keyboard('{Enter}');
        await user.click(screen.getByRole('button', { name: 'Pause checks' }));
        expect(confirm).toHaveBeenCalledTimes(1);
    });

    it('prevents a second submit or dismissal during a pending save', async () => {
        const user = userEvent.setup();
        const confirm = vi.fn();
        render(<Example onConfirm={confirm} busy />);
        await user.click(screen.getByRole('button', { name: 'Manage settings' }));
        const dialog = screen.getByRole('alertdialog');
        for (const control of within(dialog).getAllByRole('button')) expect(control).toBeDisabled();
        await user.keyboard('{Escape}');
        expect(dialog).toBeVisible();
        expect(confirm).not.toHaveBeenCalled();
    });
});
