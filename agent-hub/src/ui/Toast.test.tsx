import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toast } from './Toast';

describe('ui/Toast', () => {
    it('confirms an action with Undo, politely, at the bottom centre', async () => {
        const undo = vi.fn();
        render(<Toast message="Meeting moved to Kantoorverhuizing" action={{ label: 'Undo', onClick: undo }} />);
        const toast = screen.getByRole('status');
        expect(toast).toHaveTextContent('Meeting moved to Kantoorverhuizing');
        expect(toast.className).toContain('bottom-6');
        expect(toast.className).toContain('left-1/2');
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        expect(undo).toHaveBeenCalledTimes(1);
    });

    it('can sit in the flow and be dismissed', async () => {
        const onDismiss = vi.fn();
        render(<Toast placement="inline" message="Saved" onDismiss={onDismiss} />);
        expect(screen.getByRole('status').className).not.toContain('fixed');
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });
});
