/**
 * One list out of the two providers' upcoming meetings, as agent-hub
 * UpcomingMeetings.tsx builds it: Talk and Meet rows together, by start time,
 * each carrying the status its chip shows and what its switch may do.
 */

import type { MeetMeeting, MeetMeetings, TalkMeeting, TalkMeetings, TalkStatus, TeamsMeeting, TeamsMeetings } from './types';
import { parseWhen } from './when';

export type UpcomingRow =
    | { provider: 'talk'; key: string; status: string; noteId: string | null; toggleable: boolean; meeting: TalkMeeting }
    | { provider: 'gmeet'; key: string; status: string; noteId: string | null; toggleable: boolean; meeting: MeetMeeting }
    | { provider: 'teams'; key: string; status: string; noteId: string | null; toggleable: boolean; meeting: TeamsMeeting };

/**
 * A Meet row's chip, derived here so a flipped switch updates the chip
 * without a round trip — the server's status plus the host-controls-recording
 * refinement (a meeting you do not organise is recorded by its host).
 */
export function meetChipStatus(m: MeetMeeting, autoImport: boolean): string {
    if (m.status === 'not_organizer') return 'not_organizer';
    if (m.importedNoteId || m.status === 'imported') return 'recorded';
    if (m.excluded || !autoImport) return 'upcoming';
    return m.recordingControlledByHost ? 'manual_record' : 'will_record';
}

/**
 * A Teams row's chip (web UpcomingChips teamsChipStatus). Only the organiser
 * can import; Teams' own "record automatically" is switched on for them when
 * the settings allow it, otherwise they start the recording in Teams.
 */
export function teamsChipStatus(m: TeamsMeeting, autoImport: boolean, autoRecordArmed: boolean): string {
    if (m.status === 'organizer_only') return 'not_organizer';
    if (m.importedNoteId) return 'recorded';
    if (m.excluded || !autoImport) return 'upcoming';
    return autoRecordArmed ? 'will_record' : 'manual_record_teams';
}

/**
 * A Talk row's chip, derived here for the same reason: a toggle patches only
 * `excluded` / `recordReason` / `recordDecided` in the cache, so a copied
 * server status would still say "Will record" next to a switch set to Skip
 * (and the footer would still promise a note). The order mirrors GET
 * /talk-meetings (routes/transcriptions/nextcloud.js); a recording in
 * progress is a fact of the room, not of the switch, so it is kept as sent.
 * `isModerator === true`, not truthy: null means the room list did not answer.
 */
export function talkChipStatus(
    m: TalkMeeting,
    { autoRecord, recordingEnabled }: { autoRecord: boolean; recordingEnabled: boolean },
): TalkStatus {
    if (m.status === 'recording_now') return 'recording_now';
    if (m.recordedNoteId || m.status === 'recorded') return 'recorded';
    if (m.isModerator === false) return 'not_moderator';
    if (autoRecord && recordingEnabled && !m.excluded && m.isModerator === true) return 'will_record';
    if (!m.recordDecided) return 'decides_at_start';
    return 'upcoming';
}

/**
 * The calendar uid as well as the room: two events in one Talk room (the
 * server keeps one row per uid and token) are two rows, and each keeps its
 * own busy, error and override state. The web keys its list the same way.
 */
export const talkKey = (m: TalkMeeting) => `talk:${m.uid ?? ''}:${m.talkToken}`;
export const meetKey = (m: MeetMeeting) => `gmeet:${m.eventId}`;
export const teamsKey = (m: TeamsMeeting) => `teams:${m.eventId}`;

/** Sort key: an all-day event's bare date is LOCAL midnight (parseWhen), not UTC midnight. */
const startOf = (start: string | null) => parseWhen(start)?.date.getTime() ?? 0;

function talkRows(talk: TalkMeetings | null): UpcomingRow[] {
    return (talk?.meetings ?? []).map((m) => ({
        provider: 'talk' as const,
        key: talkKey(m),
        status: talkChipStatus(m, {
            autoRecord: Boolean(talk?.autoRecord),
            recordingEnabled: Boolean(talk?.recordingEnabled),
        }),
        noteId: m.recordedNoteId,
        // No recording backend, or not a moderator: the switch can change nothing.
        toggleable: Boolean(talk?.recordingEnabled) && m.isModerator !== false,
        meeting: m,
    }));
}

function meetRows(meet: MeetMeetings | null): UpcomingRow[] {
    return (meet?.meetings ?? []).map((m) => ({
        provider: 'gmeet' as const,
        key: meetKey(m),
        status: meetChipStatus(m, Boolean(meet?.autoImport)),
        noteId: m.importedNoteId,
        // A colleague's meeting under importScope 'organizer' ('not_organizer'):
        // only its organiser's import runs, so the switch can change nothing.
        toggleable: meet?.connection.meetScopesGranted === true && m.status !== 'not_organizer',
        meeting: m,
    }));
}

function teamsRows(teams: TeamsMeetings | null): UpcomingRow[] {
    const armed = teams?.autoRecordConfig === true && teams.connection.hasMeetingWriteScope;
    return (teams?.meetings ?? []).map((m) => ({
        provider: 'teams' as const,
        key: teamsKey(m),
        status: teamsChipStatus(m, Boolean(teams?.autoImport), armed),
        noteId: m.importedNoteId,
        // Graph gives recordings to the organiser only: for a colleague's meeting the switch can change nothing.
        toggleable: teams?.connection.teamsScopesGranted === true && m.organizerSelf,
        meeting: m,
    }));
}

export function upcomingRows(talk: TalkMeetings | null, meet: MeetMeetings | null, teams: TeamsMeetings | null = null): UpcomingRow[] {
    return [...talkRows(talk), ...meetRows(meet), ...teamsRows(teams)].sort(
        (a, b) => startOf(a.meeting.start) - startOf(b.meeting.start),
    );
}

/** The meeting as it stands after a toggle: the server's effective answer, not the request. */
export function applyRecordAnswer<M extends { excluded: boolean; recordReason: string | null; recordDecided: boolean }>(
    meeting: M,
    effectiveRecord: boolean,
): M {
    return {
        ...meeting,
        excluded: !effectiveRecord,
        recordReason: effectiveRecord ? 'opted_in' : 'opted_out',
        recordDecided: true,
    };
}
