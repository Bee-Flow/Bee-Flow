/**
 * Upcoming without a connected calendar (redesign 5.6, increment 6): one
 * action to connect, or, when the member cannot, a sentence naming the
 * administrator. Never only an explanation of what would show up here.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = vi.hoisted(() => ({
    sources: { talk: false, gmeet: false, teams: false, loading: false },
    info: null as null | { microsoft: boolean; google: boolean; orgImport: boolean; adminName: string | null },
    microsoft: vi.fn(async () => ({})),
    google: vi.fn(async () => ({})),
}));

vi.mock('../hooks/useMeetingSources', () => ({ default: () => H.sources }));
vi.mock('@/api/queries/meetingNotesConnections', () => ({ useCalendarConnectQuery: () => ({ info: H.info, loading: false }) }));
vi.mock('@/api/oauthPopupLaunchers', () => ({ openMicrosoftConsentPopup: () => H.microsoft(), openGoogleConsentPopup: () => H.google() }));
vi.mock('./UpcomingMeetings', () => ({ default: () => <div data-testid="upcoming-list" /> }));

import { renderWithClient } from '@/test/render';
import UpcomingPanel from './UpcomingPanel';

beforeEach(() => {
    H.sources = { talk: false, gmeet: false, teams: false, loading: false };
    H.info = null;
    H.microsoft.mockClear();
    H.google.mockClear();
});

describe('Upcoming without a calendar', () => {
    it('offers one action: connect the calendar (Microsoft when the installation has it)', async () => {
        const user = userEvent.setup();
        H.info = { microsoft: true, google: true, orgImport: false, adminName: 'Ilse Verbeek' };
        renderWithClient(<UpcomingPanel onOpenNote={() => {}} />);
        expect(screen.getAllByRole('button')).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Connect calendar' }));
        expect(H.microsoft).toHaveBeenCalledTimes(1);
        expect(H.google).not.toHaveBeenCalled();
        expect(screen.queryByTestId('upcoming-list')).toBeNull();
    });

    it('names the administrator when the member cannot connect one', () => {
        H.info = { microsoft: false, google: false, orgImport: false, adminName: 'Ilse Verbeek' };
        renderWithClient(<UpcomingPanel onOpenNote={() => {}} />);
        expect(screen.getByTestId('upcoming-ask-admin').textContent).toContain('ask Ilse Verbeek (your administrator)');
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('says "your administrator" when there is no name to give', () => {
        H.info = { microsoft: false, google: false, orgImport: false, adminName: null };
        renderWithClient(<UpcomingPanel onOpenNote={() => {}} />);
        expect(screen.getByTestId('upcoming-ask-admin').textContent).toContain('ask your administrator');
    });

    it('lists the coming meetings once a calendar is connected', () => {
        H.sources = { talk: false, gmeet: false, teams: true, loading: false };
        renderWithClient(<UpcomingPanel onOpenNote={() => {}} />);
        expect(screen.getByTestId('upcoming-list')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Connect calendar' })).toBeNull();
    });
});
