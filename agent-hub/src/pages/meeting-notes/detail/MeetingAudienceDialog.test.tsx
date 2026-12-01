import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithClient } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/api/transcriptionsApi', () => ({
    listOrgGroups: vi.fn().mockResolvedValue([{ id: 'g1', name: 'sales' }]),
    publishTranscription: vi.fn(),
}));
vi.mock('@/api/meetingSharingApi', () => ({
    setMeetingSharedWith: vi.fn().mockResolvedValue({ sharedWith: ['u2'], sharedWithPeople: [{ id: 'u2', name: 'Bob' }] }),
    searchMeetingColleagues: vi.fn().mockResolvedValue([]),
}));

import MeetingVisibility from './MeetingVisibility';
import * as api from '@/api/meetingSharingApi';

describe('MeetingVisibility', () => {
    it('offers Personal, the organisation and groups for a note that is not in a project', () => {
        renderWithClient(<MeetingVisibility meeting={{ id: 'm1', isPublished: false, sharedGroups: [] }} canManage onChange={() => {}} />);
        expect(screen.getByTestId('visibility-capsule')).toHaveTextContent('Personal');
        expect(screen.queryByTestId('visibility-project-locked')).not.toBeInTheDocument();
    });

    it('shows a note in a project as open to the project, not Personal, and gives no way to share it another way', () => {
        renderWithClient(<MeetingVisibility meeting={{ id: 'm1', projectId: 'p1', isPublished: false, sharedGroups: [] }} canManage onChange={() => {}} />);
        const locked = screen.getByTestId('visibility-project-locked');
        expect(locked).toHaveTextContent('Project members');
        expect(locked).toHaveAttribute('title', expect.stringContaining('cannot be shared another way'));
        expect(screen.queryByTestId('visibility-capsule')).not.toBeInTheDocument();
        expect(screen.queryByText('Personal')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('names the attendees an import shared it with, and never claims only you can access it', async () => {
        const user = userEvent.setup();
        const onChange = vi.fn();
        const people = [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bob' }];
        renderWithClient(<MeetingVisibility meeting={{ id: 'm1', isPublished: false, sharedGroups: [], sharedWith: ['u1', 'u2'], sharedWithPeople: people }} canManage onChange={onChange} />);
        const capsule = screen.getByTestId('visibility-capsule');
        expect(capsule).toHaveTextContent('Ann and Bob');
        expect(capsule).toHaveAttribute('data-mode', 'people');
        await user.click(capsule);
        expect(screen.queryByText('Only you can access')).not.toBeInTheDocument();
        expect(screen.getByText('Only you. The 2 people below lose access.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Remove Ann' }));
        await waitFor(() => expect(api.setMeetingSharedWith).toHaveBeenCalledWith('m1', ['u2']));
        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sharedWithPeople: [{ id: 'u2', name: 'Bob' }] }));
    });

    it('tells a colleague it is shared with who shared it', () => {
        renderWithClient(<MeetingVisibility meeting={{ id: 'm1', isPublished: false, sharedGroups: [], sharedWithYou: true, sharedBy: { name: 'Olivia' } }} canManage={false} />);
        expect(screen.getByTestId('visibility-shared-with-you')).toHaveTextContent('Shared with you by Olivia');
        expect(screen.queryByText('Personal')).not.toBeInTheDocument();
    });

    it('a note in a project still says the attendees keep access', () => {
        renderWithClient(<MeetingVisibility meeting={{ id: 'm1', projectId: 'p1', sharedWithPeople: [{ id: 'u1', name: 'Ann' }] }} canManage onChange={() => {}} />);
        expect(screen.getByTestId('visibility-project-locked')).toHaveTextContent('Project members + Ann');
    });
});
