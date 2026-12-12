import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SaveNoticeCapsule, SaveStatusChip } from './SaveStatusPill';

/**
 * The save state in the header, as a first-time user reads it: "Saving…", "Saved · v12", or
 * "Not saved" with the reason in plain words and a Retry when trying again can help. The
 * capsule used to show the save path's own text ("Failed to fetch", "screens[0] is missing a
 * name") and the chip beside it kept saying "Saved".
 */
describe('the save state in the header', () => {
    it('the chip says Saving…, Saved with the version, or Not saved', () => {
        const { rerender } = render(<SaveStatusChip status="saving" version={12} />);
        expect(screen.getByTestId('save-status-chip')).toHaveTextContent('Saving…');
        rerender(<SaveStatusChip status="idle" version={12} />);
        expect(screen.getByTestId('save-status-chip')).toHaveTextContent('Saved · v12');
        rerender(<SaveStatusChip status="error" version={12} />);
        expect(screen.getByTestId('save-status-chip')).toHaveTextContent('Not saved');
    });

    it('a save that could not reach the server says so in plain words and offers Retry', async () => {
        const user = userEvent.setup();
        const onRetry = vi.fn();
        render(<SaveNoticeCapsule status="error" error="Failed to fetch" errorKind="offline" onRetry={onRetry} />);
        const capsule = screen.getByTestId('save-notice-capsule');
        expect(capsule).toHaveTextContent('Not saved: the server cannot be reached. Your changes are kept in this tab.');
        expect(capsule).not.toHaveTextContent('Failed to fetch');
        await user.click(screen.getByRole('button', { name: 'Retry' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('a save the app must be fixed for points at what to check, without a Retry that cannot help', async () => {
        const user = userEvent.setup();
        const onToggleNotices = vi.fn();
        const { rerender } = render(<SaveNoticeCapsule status="error" errorKind="invalid" noticeCount={1} onRetry={vi.fn()} onToggleNotices={onToggleNotices} />);
        expect(screen.getByTestId('save-notice-capsule')).toHaveTextContent('Not saved: something in the app needs fixing first.');
        // The validator's own sentence is in the list behind "What to check"; the capsule says it in the person's language.
        rerender(<SaveNoticeCapsule status="error" error="Screen name is required" errorKind="invalid" noticeCount={1} onRetry={vi.fn()} onToggleNotices={onToggleNotices} />);
        expect(screen.getByTestId('save-notice-capsule')).toHaveTextContent('Not saved: something in the app needs fixing first.');
        expect(screen.getByTestId('save-notice-capsule')).not.toHaveTextContent('Screen name is required');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'What to check' }));
        expect(onToggleNotices).toHaveBeenCalledTimes(1);
    });

    it('a conflict or a managed app offers no Retry either', () => {
        const { rerender } = render(<SaveNoticeCapsule status="error" errorKind="conflict" onRetry={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        rerender(<SaveNoticeCapsule status="error" errorKind="managed" onRetry={vi.fn()} />);
        expect(screen.getByTestId('save-notice-capsule')).toHaveTextContent('a Solution stage manages this app');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Choose a version' })).toBeNull();
        // Someone taken off the app's builders: trying again cannot help, the capsule says why.
        rerender(<SaveNoticeCapsule status="error" errorKind="lost_access" onRetry={vi.fn()} />);
        expect(screen.getByTestId('save-notice-capsule')).toHaveTextContent('You no longer build this app.');
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    it('a conflict dialog closed without choosing can be opened again from the capsule', async () => {
        const user = userEvent.setup();
        for (const kind of ['conflict', 'part_conflict'] as const) {
            const onRetry = vi.fn();
            const { unmount } = render(<SaveNoticeCapsule status="error" errorKind={kind} onRetry={onRetry} />);
            await user.click(screen.getByRole('button', { name: 'Choose a version' }));
            expect(onRetry).toHaveBeenCalledTimes(1);
            unmount();
        }
    });
});
