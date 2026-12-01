import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MeetingLoadError } from './MeetingStatusViews';

const t = (_key: string, fallback?: string) => fallback ?? '';

describe('MeetingLoadError', () => {
    it('a meeting that is gone has a way back to the list, and no useless retry', async () => {
        const user = userEvent.setup();
        const onBack = vi.fn();
        render(<MeetingLoadError t={t} error={{ message: 'Not found', status: 404 }} onRetry={() => {}} onBack={onBack} />);
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Back to meetings' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('a failed load offers both: try again, or go back', async () => {
        const user = userEvent.setup();
        const onRetry = vi.fn();
        render(<MeetingLoadError t={t} error={{ message: 'Server error', status: 500 }} onRetry={onRetry} onBack={() => {}} />);
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Back to meetings' })).toBeInTheDocument();
    });
});
