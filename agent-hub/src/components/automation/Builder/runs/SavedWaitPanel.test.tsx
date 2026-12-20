import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as requests from '@/api/typedRequest';
import SavedWaitPanel from './SavedWaitPanel';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const run = {
    id: 'head', journeyRunId: 'live', status: 'awaiting_callback', awaitingStepId: 'wait',
    awaitingStepExpiresAt: '2027-01-03T08:13:00Z', canEdit: true, canAct: true,
};

describe('saved wait controls', () => {
    it('replaces only the current token after confirmation and drops it when the run moves on', async () => {
        const user = userEvent.setup();
        const rotate = vi.spyOn(requests, 'apiJson').mockResolvedValue({ token: 'one-use', url: 'https://bee.test/wait' });
        const { rerender } = render(<SavedWaitPanel run={run} />);
        const button = () => screen.getByRole('button', { name: 'Create new callback token' });
        await user.click(button());
        expect(screen.getByText(/immediately invalidates/)).toBeTruthy();
        expect(rotate).not.toHaveBeenCalled();
        await user.click(button());
        expect(rotate).toHaveBeenCalledWith('POST /api/automation/runs/{runId}/callback-token', { params: { runId: 'live' }, body: {} });
        const input = screen.getByLabelText('Bearer token') as HTMLInputElement;
        expect(input.type).toBe('password');
        expect(input.value).toBe('one-use');
        rerender(<SavedWaitPanel run={{ ...run, journeyRunId: 'next' }} />);
        expect(screen.queryByLabelText('Bearer token')).toBeNull();
    });

    it('drops the one-time token when a refresh revokes access to the same run', async () => {
        vi.spyOn(requests, 'apiJson').mockResolvedValue({ token: 'one-use', url: 'https://bee.test/wait' });
        const { rerender } = render(<SavedWaitPanel run={run} />);
        const user = userEvent.setup();
        for (let click = 0; click < 2; click++) await user.click(screen.getByRole('button', { name: 'Create new callback token' }));
        expect(screen.getByLabelText('Bearer token')).toBeTruthy();
        rerender(<SavedWaitPanel run={{ ...run, canEdit: false, dataHidden: true }} />);
        expect(screen.queryByLabelText('Bearer token')).toBeNull();
        rerender(<SavedWaitPanel run={run} />);
        expect(screen.queryByLabelText('Bearer token')).toBeNull();
    });

    it('names the wait even if a deadline is absent or unreadable', () => {
        const { rerender } = render(<SavedWaitPanel run={{ ...run, awaitingStepExpiresAt: null }} />);
        expect(screen.getByText('Waiting for an external callback')).toBeTruthy();
        rerender(<SavedWaitPanel run={{ ...run, status: 'awaiting_time', awaitingStepExpiresAt: 'bad' }} />);
        expect(screen.getByText('Waiting until the selected time')).toBeTruthy();
    });

    it('never offers credentials for a hidden or read-only run', () => {
        const { rerender } = render(<SavedWaitPanel run={{ ...run, dataHidden: true }} />);
        expect(screen.queryByRole('button')).toBeNull();
        rerender(<SavedWaitPanel run={{ ...run, canEdit: false }} />);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('stops only the expected timer and refreshes the run', async () => {
        const user = userEvent.setup();
        const cancelled = vi.fn();
        const post = vi.spyOn(requests, 'apiRequest').mockResolvedValue(new Response());
        render(<SavedWaitPanel run={{ ...run, status: 'awaiting_time' }} onCancelled={cancelled} />);
        const button = () => screen.getByRole('button', { name: 'Cancel wait' });
        await user.click(button());
        expect(post).not.toHaveBeenCalled();
        await user.click(button());
        expect(post).toHaveBeenCalledWith('POST /api/automation/runs/{runId}/cancel', {
            params: { runId: 'live' }, body: { expectedLegId: 'live', expectedStepId: 'wait' },
        });
        expect(cancelled).toHaveBeenCalledOnce();
    });
});
