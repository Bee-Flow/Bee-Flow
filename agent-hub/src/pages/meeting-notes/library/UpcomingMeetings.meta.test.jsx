import { act, fireEvent, screen, within } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Scheduled row (M5) on screen: date block + `time · duration · participants · provider`, the tags from meeting_prefs, and the footer line about what happens to the OTHER participants. The rules themselves are in `../lib/upcomingMeta.js` (and are tested there); here what matters is that the row really shows them.
 */

vi.mock('@/api/transcriptionsApi', () => ({
    listTalkMeetings: vi.fn(),
    setMeetingRecord: vi.fn(),
    listGoogleMeetMeetings: vi.fn(),
    setGoogleMeetMeetingRecord: vi.fn(),
}));
vi.mock('@/lib/googleOAuthPopup', () => ({ openGoogleOAuthPopup: vi.fn() }));
vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));

import { listTalkMeetings, listGoogleMeetMeetings, setMeetingRecord } from '@/api/transcriptionsApi';
import { renderWithClient } from '@/test/render';
import UpcomingMeetings from './UpcomingMeetings';

const talkMeeting = (over = {}) => ({
    talkToken: 'tok1', uid: 'uid1', title: 'Talk standup',
    start: '2026-07-18T09:00:00Z', end: '2026-07-18T09:30:00Z',
    organizer: { cn: 'Sanne', email: 'sanne@example.com' },
    attendees: [{ cn: 'Ines', email: 'ines@example.com' }, { cn: 'Joris', email: 'joris@example.com' }],
    excluded: false, status: 'will_record', isModerator: true, recordedNoteId: null,
    ...over,
});
const gmeetMeeting = (over = {}) => ({
    eventId: 'ev1', iCalUID: 'ic1', title: 'Meet planning',
    start: '2026-07-18T08:00:00Z', end: '2026-07-18T09:30:00Z',
    organizerEmail: 'me@example.com', organizerSelf: true,
    attendees: [{ email: 'me@example.com', self: true }, { email: 'ines@example.com' }],
    meetingCode: 'abc-defg-hij', meetLink: 'https://meet.google.com/abc-defg-hij',
    excluded: false, recordingControlledByHost: false, importedNoteId: null, status: 'will_import',
    ...over,
});
// autoRecord as the server sends it (nextcloud.js): the Talk chip is derived locally from it (talkChipStatus).
const talkPayload = (meetings = [], over = {}) => ({ recordingEnabled: true, autoRecord: true, recordingMode: 'audio', meetings, ...over });
const gmeetPayload = (meetings = [], over = {}) => ({
    connection: { googleConnected: true, meetScopesGranted: true, hasSettingsScope: true, needsReauth: false },
    autoImport: true, meetings,
    ...over,
});

const hhmm = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const metaOf = async (title) => {
    await screen.findByText(title);
    return screen.getAllByTestId('upcoming-meta').map(el => el.textContent).join('\n');
};

describe('UpcomingMeetings — datumblok, meta en tags', () => {
    beforeEach(() => {
        listTalkMeetings.mockReset().mockResolvedValue(talkPayload());
        listGoogleMeetMeetings.mockReset().mockResolvedValue(gmeetPayload());
    });

    it('toont tijd · duur · deelnemers · provider voor een Meet-rij', async () => {
        listGoogleMeetMeetings.mockResolvedValue(gmeetPayload([gmeetMeeting()]));
        renderWithClient(<UpcomingMeetings />);

        const meta = await metaOf('Meet planning');
        expect(meta).toContain(`${hhmm('2026-07-18T08:00:00Z')}–${hhmm('2026-07-18T09:30:00Z')}`);
        expect(meta).toContain('1 hr 30 min');
        expect(meta).toContain('2 participants');
        expect(meta).toContain('Meet');
    });

    it('zegt "participants unknown" — niet "0 participants" — als de uitnodiging niemand noemt', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([
            talkMeeting({ attendees: [], organizer: null, recordReason: 'unknown_size', excluded: true }),
        ]));
        renderWithClient(<UpcomingMeetings />);

        const meta = await metaOf('Talk standup');
        expect(meta).toContain('participants unknown');
        expect(meta).not.toContain('0 participants');
        expect(meta).not.toMatch(/\b0 /);
        // En de toggle vertelt waarom hij dan uit staat.
        expect(screen.getByRole('button', { name: 'Make notes of Talk standup' }))
            .toHaveAttribute('title', "Off by default: the calendar doesn't say who is coming.");
    });

    it('een hele-dag-afspraak zegt "All day" en toont GEEN duur', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting({ start: '2026-07-18', end: '2026-07-19' })]));
        renderWithClient(<UpcomingMeetings />);

        const meta = await metaOf('Talk standup');
        expect(meta).toContain('All day');
        expect(meta).not.toContain('min');
        expect(meta).not.toContain('hr');
        // Het datumblok toont wél de dag uit de uitnodiging.
        expect(screen.getByTestId('upcoming-date').textContent)
            .toContain(new Date(2026, 6, 18).toLocaleDateString(undefined, { day: 'numeric' }));
    });

    it('zonder begintijd staat er een agendaglyph met uitleg, geen verzonnen datum', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting({ start: null, end: null })]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        const block = screen.getByTestId('upcoming-date');
        expect(block).toHaveAttribute('title', 'This meeting has no start time in the calendar.');
        expect(block.textContent).toBe('');
    });

    it('rendert de tags uit meeting_prefs als chips, en geen tagrij als er geen zijn', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting({ tags: ['dataweging', ' spelersmonitor ', 42, ''] })]));
        listGoogleMeetMeetings.mockResolvedValue(gmeetPayload([gmeetMeeting()]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        const rows = screen.getAllByTestId('meeting-tags');
        expect(rows).toHaveLength(1);                       // alleen de Talk-rij heeft tags
        expect(within(rows[0]).getByText('dataweging')).toBeInTheDocument();
        expect(within(rows[0]).getByText('spelersmonitor')).toBeInTheDocument();
        expect(rows[0].textContent).not.toContain('42');
        // Read-only in this panel: there is no route yet that writes tags to an
        // APPOINTMENT, so there is also no button that promises it can.
        expect(within(rows[0]).queryByText('Add tag')).not.toBeInTheDocument();
    });
});

describe('UpcomingMeetings — de voetregel belooft alleen wat de bot echt doet', () => {
    beforeEach(() => {
        listTalkMeetings.mockReset().mockResolvedValue(talkPayload());
        listGoogleMeetMeetings.mockReset().mockResolvedValue(gmeetPayload());
    });

    it('toont de write-back-zin alleen als de payload zegt dat postSummaryBack aan staat', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting()], { postSummaryBack: true }));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        const notice = screen.getByTestId('upcoming-notice').textContent;
        expect(notice).toContain('posted back into the conversation');
        // Even with write-back the message is `silent: true` — so no notification.
        expect(notice).toContain('nobody gets a notification');
    });

    it('doet geen enkele bewering als de payload postSummaryBack niet meestuurt', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting()]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        expect(screen.queryByTestId('upcoming-notice')).not.toBeInTheDocument();
    });

    it('ontkent de write-back als de payload zegt dat hij uit staat', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([talkMeeting()], { postSummaryBack: false }));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        expect(screen.getByTestId('upcoming-notice').textContent).toContain('posts nothing back into the conversation');
    });

    it('een Meet-rij voegt de leesrecht-zin toe — over een melding gaat hij niet', async () => {
        listGoogleMeetMeetings.mockResolvedValue(gmeetPayload([gmeetMeeting()]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Meet planning');
        const notice = screen.getByTestId('upcoming-notice').textContent;
        expect(notice).toContain('can read the note afterwards');
        expect(notice).toContain('does not notify them');
        // Zonder autoRecordConfig staat de opnamemelding-zin er NIET.
        expect(notice).not.toContain('auto-recording');
    });

    it('een uitgezette Meet-rij laat de voetregel leeg — geen notitie, geen gevolg om uit te leggen', async () => {
        listGoogleMeetMeetings.mockResolvedValue(gmeetPayload([gmeetMeeting({ excluded: true, status: 'excluded' })]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Meet planning');
        expect(screen.queryByTestId('upcoming-notice')).not.toBeInTheDocument();
    });
});

describe('UpcomingMeetings — het scherm zegt niet het tegenovergestelde van de server', () => {
    beforeEach(() => {
        listTalkMeetings.mockReset().mockResolvedValue(talkPayload());
        listGoogleMeetMeetings.mockReset().mockResolvedValue(gmeetPayload());
        setMeetingRecord.mockReset().mockResolvedValue({ ok: true, record: true, effectiveRecord: true, overridden: false });
    });

    it('een onbeslist gesprek heet niet "Skip" en niet "Upcoming"', async () => {
        // The engine still counts who is in the call at its start. "Skip" and a bare
        // "Upcoming" both claim that nothing happens.
        listTalkMeetings.mockResolvedValue(talkPayload([
            talkMeeting({ excluded: true, recordReason: 'unknown_size', recordDecided: false, status: 'decides_at_start' }),
        ]));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        expect(screen.getAllByText('Decides at start').length).toBeGreaterThan(0);
        expect(screen.queryByText('Skip')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Make notes of Talk standup/ }).getAttribute('title'))
            .toContain('counts who is in the call when it starts');
    });

    it('een beslist uitgezette rij zegt gewoon "Skip"', async () => {
        listTalkMeetings.mockResolvedValue(talkPayload([
            talkMeeting({ excluded: true, recordReason: 'small_meeting', recordDecided: true, status: 'upcoming' }),
        ]));
        renderWithClient(<UpcomingMeetings />);
        await screen.findByText('Talk standup');
        expect(screen.getByText('Skip')).toBeInTheDocument();
    });

    it('de uitleg bij "participants unknown" komt ook echt in de rij terecht', async () => {
        // The line is computed in the lib and tested there; nothing checked whether it
        // reached the DOM, so `title={seg.title}` could drop out unnoticed.
        listTalkMeetings.mockResolvedValue(talkPayload([
            talkMeeting({ attendees: [], organizer: null, recordReason: 'unknown_size', excluded: true }),
        ]));
        renderWithClient(<UpcomingMeetings />);
        await screen.findByText('Talk standup');
        expect(screen.getByText('participants unknown').getAttribute('title'))
            .toContain("doesn't list who is coming");
    });

    it('een klik die door een bredere regel wordt overruled springt terug én legt uit', async () => {
        // Eén FALSE wint — de org-brede rij, of de serie. De PATCH kaatste de
        // vraag terug, de rij sprong op "Record" en stond bij de volgende load
        // weer op "Skip", zonder één woord waarom.
        listTalkMeetings.mockResolvedValue(talkPayload([
            talkMeeting({ excluded: true, recordReason: 'opted_out', recordDecided: true, status: 'upcoming' }),
        ]));
        setMeetingRecord.mockResolvedValue({ ok: true, record: true, effectiveRecord: false, overridden: true });
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Talk standup');
        const toggle = screen.getByRole('button', { name: /Make notes of Talk standup/ });
        await act(async () => { fireEvent.click(toggle); });

        expect(screen.getByText('Skip')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Make notes of Talk standup/ }).getAttribute('title'))
            .toContain('Kept off by a wider rule');
    });

    it('waarschuwt over Meets eigen opnamemelding zodra deze knop hem kan aanzetten', async () => {
        listGoogleMeetMeetings.mockResolvedValue(gmeetPayload([gmeetMeeting({ organizerSelf: true })], { autoRecordConfig: true }));
        renderWithClient(<UpcomingMeetings />);

        await screen.findByText('Meet planning');
        const notice = screen.getByTestId('upcoming-notice').textContent;
        expect(notice).toContain('turns on Meet’s own auto-recording');
        expect(notice).toContain('announces a running recording to everyone');
    });

    it('zegt niets over de voetregel als er niets wordt opgenomen', async () => {
        // `!excluded` is the state of the SWITCH, not the outcome: here the banner
        // above reports that the recording back-end is not configured.
        listTalkMeetings.mockResolvedValue(talkPayload(
            [talkMeeting({ excluded: false, status: 'upcoming' })],
            { recordingEnabled: false, postSummaryBack: true },
        ));
        renderWithClient(<UpcomingMeetings />);
        await screen.findByText('Talk standup');
        expect(screen.queryByTestId('upcoming-notice')).not.toBeInTheDocument();
    });

    it('meldt GEEN nul aan de rail als beide bronnen faalden', async () => {
        // "Upcoming 0" reads as "you have no meetings"; it was "we could not fetch them".
        listTalkMeetings.mockRejectedValue(new Error('talk down'));
        listGoogleMeetMeetings.mockRejectedValue(new Error('meet down'));
        const onRowsChange = vi.fn();
        renderWithClient(<UpcomingMeetings onRowsChange={onRowsChange} />);

        await screen.findByText("Couldn't load Nextcloud Talk meetings");
        expect(onRowsChange).toHaveBeenLastCalledWith(null);
    });
});
