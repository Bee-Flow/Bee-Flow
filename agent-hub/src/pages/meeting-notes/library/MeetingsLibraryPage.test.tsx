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

    it('puts its tabs straight under the header, outside the scrolling content, as the other lists do', () => {
        renderPage();
        const page = screen.getByTestId('library-page');
        expect(screen.getByRole('tablist').parentElement?.parentElement).toBe(page);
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

    // Parity with the pre-redesign rail (2026-11-28): one click for whose, one for a tag, and the report in sight.
    it('filters on whose meetings with one click', async () => {
        const user = userEvent.setup();
        renderPage({ meetings: [
            { id: 'a', title: 'My standup', ownerId: 'me', isOwner: true, createdAt: '2026-11-20T09:00:00.000Z' },
            { id: 'b', title: 'Their standup', ownerId: 'other', isOwner: false, createdAt: '2026-11-21T09:00:00.000Z' },
        ] });
        await user.click(screen.getByRole('button', { name: 'Shared with me' }));
        expect(screen.queryByRole('button', { name: 'My standup' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Their standup' })).toBeTruthy();
    });

    it('shows the tags as chips with their counts, one click filters', async () => {
        const user = userEvent.setup();
        renderPage({
            meetings: [
                { id: 'a', title: 'Move', tags: ['verhuizing'], createdAt: '2026-11-20T09:00:00.000Z' },
                { id: 'b', title: 'Client', tags: ['klant'], createdAt: '2026-11-21T09:00:00.000Z' },
            ],
            tags: [{ tag: 'verhuizing', count: 1 }, { tag: 'klant', count: 1 }],
        });
        const chip = screen.getByRole('button', { name: /verhuizing/ });
        expect(chip.textContent).toContain('1');
        await user.click(chip);
        expect(chip.getAttribute('aria-pressed')).toBe('true');
        expect(screen.queryByRole('button', { name: 'Client' })).toBeNull();
    });

    it('offers "Select for report" in sight, which turns the rows into a selection', async () => {
        const user = userEvent.setup();
        const props = renderPage();
        await user.click(screen.getByRole('button', { name: 'Select for report' }));
        expect(screen.getByText(/Pick up to 10 meetings/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Overleg kantoorverhuizing' }));
        expect(props.onOpen).not.toHaveBeenCalled();
        expect(screen.getByText(/1 picked/)).toBeTruthy();
    });

    it('groups the meetings by date, newest first', () => {
        const today = new Date();
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
        renderPage({ meetings: [
            { id: 'a', title: 'Old', createdAt: '2025-03-04T09:00:00.000Z' },
            { id: 'b', title: 'Now', createdAt: today.toISOString() },
            { id: 'c', title: 'Before', createdAt: yesterday.toISOString() },
        ] });
        const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
        expect(headings[0]).toMatch(/^Today/);
        expect(headings[1]).toMatch(/^Yesterday/);
        expect(headings[2]).toMatch(/2025/);
    });

    it('shows a tick box on every row while picking meetings for the report', async () => {
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByRole('button', { name: 'Select for report' }));
        const row = screen.getByRole('button', { name: 'Overleg kantoorverhuizing' });
        expect(row.getAttribute('aria-pressed')).toBe('false');
        await user.click(row);
        expect(row.getAttribute('aria-pressed')).toBe('true');
    });
});
