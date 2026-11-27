import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Banner } from './Banner';
import { Button } from './Button';

describe('ui/Banner', () => {
    it('states the page condition with one action and can be dismissed', async () => {
        const onDismiss = vi.fn();
        render(<Banner tone="warning" message="Your calendar is not connected." action={<Button size="sm">Connect your calendar</Button>} onDismiss={onDismiss} />);
        expect(screen.getByRole('status')).toHaveTextContent('Your calendar is not connected.');
        expect(screen.getByRole('button', { name: 'Connect your calendar' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('announces an error at once', () => {
        render(<Banner tone="danger" message="You are offline." />);
        expect(screen.getByRole('alert')).toHaveTextContent('You are offline.');
    });
});
