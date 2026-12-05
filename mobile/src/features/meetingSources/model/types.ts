/**
 * The live-meeting sources of Meeting Notes: Nextcloud Talk and Google Meet,
 * both for what is coming up (auto-record toggles) and for what already
 * happened (recordings to import), plus plain Nextcloud audio files.
 *
 * Traced to server/routes/transcriptions/nextcloud.js and gmeet.js; a Talk
 * meeting's calendar fields are core/meetingNotes/talkCalendar.js, a Meet
 * one's gmeetCalendar.js.
 *
 * Microsoft Teams (routes/transcriptions/teams.js) is the third source: upcoming
 * meetings from the Outlook calendar with organiser-only toggles, recordings
 * to import, and the person's own settings (routes/teamsNotesSettings.js).
 */

/** Why a meeting is (not) recorded by default: meetingPrefsStore `decide`. */
export type RecordReason = 'opted_in' | 'opted_out' | 'small_meeting' | 'unknown_size' | string;

/** The fields both providers' upcoming rows share, as the row renders them. */
export interface UpcomingBase {
    title: string;
    /** ISO time, or a bare date for an all-day event, or null when unknown. */
    start: string | null;
    end: string | null;
    /** The EFFECTIVE switch: true means "will not be recorded". */
    excluded: boolean;
    recordReason: RecordReason | null;
    /** False while the outcome waits on a head count at the start of the call. */
    recordDecided: boolean;
    /** The tags on the calendar event's preferences (not a note's tags). */
    tags: string[];
    attendees: unknown[];
    participantCount?: number | null;
}

export type TalkStatus =
    | 'recording_now'
    | 'recorded'
    | 'not_moderator'
    | 'will_record'
    | 'decides_at_start'
    | 'upcoming';

export interface TalkMeeting extends UpcomingBase {
    uid: string | null;
    talkToken: string;
    organizer: unknown;
    /** Null when the room list did not answer. */
    isModerator: boolean | null;
    status: TalkStatus;
    recordedNoteId: string | null;
}

export interface TalkMeetings {
    /** The Talk recording backend is configured; without it nothing can auto-record. */
    recordingEnabled: boolean;
    autoRecord: boolean;
    recordingMode: 'audio' | 'video' | string;
    /** Undefined when the server did not say — not the same as false. */
    postSummaryBack: boolean | undefined;
    meetings: TalkMeeting[];
}

export interface MeetConnection {
    /** The installation has a Google OAuth client; false when the server did not say. */
    googleConfigured: boolean;
    googleConnected: boolean;
    meetScopesGranted: boolean;
    hasSettingsScope: boolean;
    needsReauth: boolean;
}

export interface MeetMeeting extends UpcomingBase {
    eventId: string;
    meetingCode: string | null;
    organizerEmail: string | null;
    organizerSelf: boolean;
    recordingControlledByHost: boolean;
    importedNoteId: string | null;
    status: string;
}

export interface MeetMeetings {
    connection: MeetConnection;
    autoImport: boolean;
    autoRecordConfig: boolean;
    meetings: MeetMeeting[];
}

/** What a record toggle answers: the state that holds after the write. */
export interface RecordAnswer {
    effectiveRecord: boolean;
    /** A wider rule (org-wide, or the series) kept it from what was asked. */
    overridden: boolean;
    /**
     * What the PATCH did to Meet's own auto-recording ('set', 'unset',
     * 'series_only', 'overridden', ...); absent when the server sent none.
     */
    autoRecordingConfig?: string;
}

export interface TalkRecording {
    name: string;
    path: string;
    size: number | null;
    lastModified: string | null;
    kind: 'audio' | 'video' | string;
}

export interface TalkRoom {
    token: string;
    /** The conversation's display name; absent when Talk did not answer. */
    name: string | null;
    recordings: TalkRecording[];
}

export interface NextcloudFile {
    name: string;
    path: string;
    size: number | null;
    lastModified: string | null;
}

export type MeetRecordingState = 'available' | 'processing' | 'none';

export interface MeetRecording {
    eventId: string;
    meetingCode: string | null;
    title: string;
    start: string | null;
    end: string | null;
    recordingState: MeetRecordingState;
    importedNoteId: string | null;
}

export interface MeetImportJob {
    id: string;
    title: string | null;
    meetingStart: string | null;
    status: string;
    errorCode: string | null;
    transcriptionId: string | null;
}

/** What an import answers: a note id, or (Meet only) a job still waiting on Google. */
export interface ImportResult {
    id: string | null;
    pending: boolean;
}

export interface TeamsConnection {
    microsoftConnected: boolean;
    /** Calendar and recording access granted. */
    teamsScopesGranted: boolean;
    /** OnlineMeetings.ReadWrite granted: Teams' own auto-recording can be switched on. */
    hasMeetingWriteScope: boolean;
    /** The transcript fallback is allowed. */
    hasTranscriptScope: boolean;
    needsReauth: boolean;
}

export interface TeamsMeeting extends UpcomingBase {
    eventId: string;
    seriesMasterId: string | null;
    organizerSelf: boolean;
    recordingControlledByHost: boolean;
    importedNoteId: string | null;
    status: string;
}

export interface TeamsMeetings {
    connection: TeamsConnection;
    autoImport: boolean;
    /** The organisation switched automatic import off for everyone. */
    autoImportOrgOff: boolean;
    autoRecordConfig: boolean;
    meetings: TeamsMeeting[];
}

export type TeamsRecordingState = 'available' | 'transcript_only' | 'processing' | 'none';

export interface TeamsRecording {
    eventId: string;
    title: string;
    start: string | null;
    end: string | null;
    recordingState: TeamsRecordingState;
    importedNoteId: string | null;
}

/** Where the text of a note comes from: Bee Flow transcribes the recording, or the transcript Teams made. */
export type TeamsTextSource = 'recording' | 'transcript';

/** GET /api/teams-notes-settings/user/me, in the fields the phone reads and writes. */
export interface TeamsNotesSettings {
    source: TeamsTextSource;
    autoImport: boolean;
    autoRecordConfig: boolean;
    language: string;
    lookbackHours: number | null;
}

export interface TeamsNotesUser {
    settings: TeamsNotesSettings;
    connection: TeamsConnection;
    /** The organisation imports this person's Teams meetings itself. */
    orgImportActive: boolean;
}
