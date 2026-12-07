import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithClient } from '@/test/render';
import { describe, expect, it } from 'vitest';

import MeetingHomeControl from './MeetingHomeControl';
import type { HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import type { MeetingNote } from './meetingDetailTypes';

/** The page holds which dialog is open, as MeetingDetail does. */
function Page({ meeting }: { meeting: MeetingNote }) {
    const [overlay, setOverlay] = useState<HomeOverlay>(null);
    return (
        <MeetingHomeControl
            meeting={meeting} projectName="Project" viewer={{ id: 'me', name: 'Me' }}
            overlay={overlay} onOverlayChange={setOverlay} setLocal={() => {}} refresh={() => {}}
        />
    );
}

describe('MeetingHomeControl', () => {
    it('is the one place to share a meeting: the owner reaches the organisation and groups from the Share dialog', async () => {
        const user = userEvent.setup();
        renderWithClient(<Page meeting={{ id: 'm1', title: 'Weekly', isOwner: true, isPublished: false, sharedGroups: [] }} />);
        await user.click(screen.getByTestId('home-chip'));
        await user.click(await screen.findByTestId('share-edit-audience'));
        expect(await screen.findByRole('dialog', { name: 'Who can open this meeting' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Entire organisation' })).toBeInTheDocument();
    });

    it('tells a colleague it was shared with who shared it, never that it is private', async () => {
        const user = userEvent.setup();
        renderWithClient(<Page meeting={{ id: 'm1', title: 'Weekly', isOwner: false, isPublished: false, sharedGroups: [], sharedWithYou: true, sharedBy: { name: 'Olivia' } }} />);
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Shared with you by Olivia');
        await user.click(screen.getByTestId('home-chip'));
        // A reader does not get the list of everyone else, so the dialog names no count it cannot know.
        expect(await screen.findByText('You can open this because Olivia shared it with you.')).toBeInTheDocument();
        expect(screen.queryByText(/1 person can open this/)).toBeNull();
        expect(screen.getByTestId('share-person-me')).toHaveTextContent('Me (you)');
        expect(screen.getByTestId('share-home')).toHaveTextContent('Shared with you by Olivia');
    });

    it('offers a reader no way to change it', async () => {
        const user = userEvent.setup();
        renderWithClient(<Page meeting={{ id: 'm1', title: 'Weekly', isOwner: false, sharedBy: { name: 'Olivia' } }} />);
        await user.click(screen.getByTestId('home-chip'));
        expect(screen.queryByTestId('share-edit-audience')).toBeNull();
    });
});
