import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import LostAccessDialog from './LostAccessDialog';
import { studioAppsApi } from '../studioAppsApi';

describe('LostAccessDialog', () => {
    beforeEach(() => { vi.restoreAllMocks(); });

    it('says the person no longer builds the app, offers the app when it is published to them, and no retry', async () => {
        vi.spyOn(studioAppsApi, 'getApp').mockResolvedValue({ app: { id: 'a1' }, readOnly: true });
        const onClose = vi.fn();
        const onOpenAsViewer = vi.fn();
        renderWithClient(<LostAccessDialog open appId="a1" onClose={onClose} onOpenAsViewer={onOpenAsViewer} />);
        expect(screen.getByText('You no longer build this app.')).toBeInTheDocument();
        // True for someone the owner took off and for someone who left: it names no one.
        expect(screen.queryByText(/owner took you/)).toBeNull();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Use the app' }));
        expect(onOpenAsViewer).toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Back to the Studio' }));
        expect(onClose).toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: /retry|try again/i })).not.toBeInTheDocument();
    });

    it('offers only the way back when the app is not published to them', async () => {
        vi.spyOn(studioAppsApi, 'getApp').mockRejectedValue(Object.assign(new Error('x'), { status: 403, code: 'no_longer_builder' }));
        renderWithClient(<LostAccessDialog open appId="a1" onClose={vi.fn()} onOpenAsViewer={vi.fn()} />);
        expect(await screen.findByRole('button', { name: 'Back to the Studio' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Use the app' })).not.toBeInTheDocument();
    });
});
