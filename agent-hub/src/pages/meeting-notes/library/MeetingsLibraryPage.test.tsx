/**
 * Meetings as one list page (redesign 5.6, increment 6): the title is
 * "Meetings", tabs Past and Upcoming, a meeting opens with one click, and the
 * header's menu holds the report and the notes styles.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { renderWithClient } from '@/test/render';
import MeetingsLibraryPage from './MeetingsLibraryPage';

const meetings = [
    { id: 'm-1', title: 'Overleg kantoorverhuizing', status: 'completed', createdAt: '2026-11-20T09:00:00.000Z', durationSeconds: 2340, actionsOpen: 3, actionsTotal: 3 },
    { id: 'm-2', title: 'Klantgesprek jaarafsluiting', status: 'processing', createdAt: '2026-11-27T09:00:00.000Z' },
];

function renderPage(over: Partial<React.ComponentProps<typeof MeetingsLibraryPage>> = {}) {
    const props = {
        meetings, loading: false, error: null, onRetry: () => {}, currentUserId: 'me', tags: [],
        onOpen: vi.fn(), onNewMeeting: vi.fn(), ...over,
    };
    renderWithClient(<MeetingsLibraryPage {...props} />);
    return props;
}

describe('the Meetings list page', () => {
    it('is called Meetings, never "Meeting notes"', () => {
        renderPage();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Meetings');
        expect(document.body.textContent).not.toMatch(/Meeting notes/i);
    });

    it('opens a meeting with one click on its row', async () => {
        const user = userEvent.setup();
        const props = renderPage();
        await user.click(screen.getByRole('button', { name: 'Overleg kantoorverhuizing' }));
        expect(props.onOpen).toHaveBeenCalledWith('m-1');
    });

    it('shows a meeting that is being transcribed as "Transcribing"', () => {
        renderPage();
        expect(screen.getByText('Transcribing')).toBeTruthy();
    });

    it('switches between Past and Upcoming', async () => {
        const user = userEvent.setup();
        renderPage();
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Past', 'Upcoming']);
        await user.click(screen.getByRole('tab', { name: 'Upcoming' }));
        expect(screen.getByRole('tab', { name: 'Upcoming' }).getAttribute('aria-selected')).toBe('true');
        expect(screen.queryByRole('button', { name: 'Overleg kantoorverhuizing' })).toBeNull();
    });

    it('says how many meetings there are in the muted line under the toolbar, and how many a filter leaves', async () => {
        const user = userEvent.setup();
        renderPage();
        expect(screen.getByTestId('meetings-total')).toHaveTextContent('2 meetings');
        await user.type(screen.getByRole('searchbox'), 'klant');
        expect(screen.getByTestId('meetings-total')).toHaveTextContent('1 of 2 meetings');
    });

    it('starts a new meeting from the header', async () => {
        const user = userEvent.setup();
        const props = renderPage();
        await user.click(screen.getByRole('button', { name: 'New meeting' }));
        expect(props.onNewMeeting).toHaveBeenCalledTimes(1);
    });

    it('keeps the report and the notes styles in the header menu', async () => {
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: 'Report across meetings' })).toBeTruthy();
        await user.click(screen.getByRole('menuitem', { name: 'Notes styles' }));
        expect(await screen.findByRole('dialog', { name: 'Notes styles' })).toBeTruthy();
    });
});
