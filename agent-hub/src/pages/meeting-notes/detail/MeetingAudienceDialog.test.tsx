import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithClient } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/api/transcriptionsApi', () => ({
    listOrgGroups: vi.fn().mockResolvedValue([{ id: 'g1', name: 'sales' }]),
    publishTranscription: vi.fn(),
}));

import * as api from '@/api/transcriptionsApi';
import MeetingAudienceDialog from './MeetingAudienceDialog';

describe('MeetingAudienceDialog', () => {
    it('offers Personal, the organisation and groups for a meeting, in one dialog', () => {
        renderWithClient(<MeetingAudienceDialog meeting={{ id: 'm1', isPublished: false, sharedGroups: [] }} onClose={() => {}} onChange={() => {}} />);
        expect(screen.getByRole('dialog', { name: 'Who can open this meeting' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Personal' })).toBeChecked();
        expect(screen.getByRole('radio', { name: 'Entire organisation' })).not.toBeChecked();
    });

    it('writes the choice at once and reports the server\'s answer', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        vi.mocked(api.publishTranscription).mockResolvedValue({ isPublished: true, sharedGroups: [] });
        renderWithClient(<MeetingAudienceDialog meeting={{ id: 'm1', isPublished: false, sharedGroups: [] }} onClose={() => {}} onChange={onChange} />);
        await user.click(screen.getByRole('radio', { name: 'Entire organisation' }));
        // Widening asks first, with a sentence that names who gets access.
        await user.click(await screen.findByRole('button', { name: /share|yes|confirm|continue/i }));
        await waitFor(() => expect(api.publishTranscription).toHaveBeenCalledWith('m1', true, []));
        expect(onChange).toHaveBeenCalledWith({ isPublished: true, sharedGroups: [] });
    });

    it('Personal also clears the people the meeting was shared with by name', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        vi.mocked(api.publishTranscription).mockResolvedValue({ isPublished: false, sharedGroups: [] });
        renderWithClient(<MeetingAudienceDialog meeting={{ id: 'm1', isPublished: true, sharedGroups: [] }} onClose={() => {}} onChange={onChange} />);
        await user.click(screen.getByRole('radio', { name: 'Personal' }));
        await waitFor(() => expect(onChange).toHaveBeenCalledWith({ isPublished: false, sharedGroups: [], sharedWith: [], sharedWithPeople: [] }));
    });
});
