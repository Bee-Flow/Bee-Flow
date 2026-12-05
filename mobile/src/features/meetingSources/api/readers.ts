/**
 * Contract readers for the meeting-source routes, each traced to the handler
 * that serialises it:
 *
 *   /talk-meetings              nextcloud.js — `{ ...talkCalendar row, isModerator,
 *                               recordingNow, excluded, tags, recordReason,
 *                               recordDecided, recordedNoteId, status }`
 *   /gmeet-meetings             gmeet.js — `{ ...gmeetCalendar row, excluded, tags,
 *                               recordReason, recordDecided, organizerSelf,
 *                               recordingControlledByHost, importedNoteId, status }`
 *   PATCH either                `{ effectiveRecord, overridden }`
 *   /nextcloud-talk-recordings  `{ folder, count, rooms: [{ token, name?, recordings }] }`
 *   /nextcloud-audio-files      `{ folder, count, items: [{ name, path, size, contentType, lastModified }] }`
 *   /gmeet-recordings           `{ connection, items: [...] }`
 *   /gmeet-imports              `{ items: [...] }`
 *   /from-nextcloud             the ingested note (`{ id, title, … }`)
 *   /teams-meetings             teams.js — like /gmeet-meetings, with `seriesMasterId`, `autoImportOrgOff`
 *   /teams-recordings           `{ connection, items }`; /teams-imports `{ items }` (same job rows as Meet)
 *   /from-teams                 the note when already ingested, else 202 `{ jobId, status }`
 *   /from-gmeet                 the note when already ingested, else 202 `{ jobId, status }`
 *                               (the import runs in the background; follow /gmeet-imports)
 */

import { field, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type {
    ImportResult,
    MeetConnection,
    MeetImportJob,
    MeetMeetings,
    MeetRecording,
    NextcloudFile,
    RecordAnswer,
    TalkMeetings,
    TalkRoom,
    TeamsConnection,
    TeamsMeetings,
    TeamsNotesUser,
    TeamsRecording,
} from '../model/types';

const UPCOMING_BASE = {
    title: field.str(''),
    start: field.strOrNull,
    end: field.strOrNull,
    excluded: field.bool(false),
    recordReason: field.strOrNull,
    recordDecided: field.bool(true),
    tags: field.strArray,
    attendees: (v: unknown): unknown[] => (Array.isArray(v) ? v : []),
    participantCount: field.numOrNull,
};

const readTalkMeeting = shapeOf({
    ...UPCOMING_BASE,
    uid: field.strOrNull,
    talkToken: field.str(''),
    organizer: field.raw,
    isModerator: (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null),
    status: field.oneOf(
        ['recording_now', 'recorded', 'not_moderator', 'will_record', 'decides_at_start', 'upcoming'] as const,
        'upcoming',
    ),
    recordedNoteId: field.strOrNull,
});

export const readTalkMeetings: (raw: unknown) => TalkMeetings = shapeOf({
    recordingEnabled: field.bool(false),
    autoRecord: field.bool(false),
    recordingMode: field.str('audio'),
    postSummaryBack: field.optBool,
    meetings: field.list(readTalkMeeting),
});

/**
 * GET /api/talk-notes-settings/user/me (routes/talkNotesSettings.js): whether
 * this account has Nextcloud connected at all. Only an explicit `true` counts.
 */
export function readNextcloudConnected(raw: unknown): boolean {
    return pick(raw, 'nextcloudConnected') === true;
}

const readConnection: (raw: unknown) => MeetConnection = shapeOf({
    googleConfigured: field.bool(false),
    googleConnected: field.bool(false),
    meetScopesGranted: field.bool(false),
    hasSettingsScope: field.bool(false),
    needsReauth: field.bool(false),
});

const readMeetMeeting = shapeOf({
    ...UPCOMING_BASE,
    eventId: field.str(''),
    meetingCode: field.strOrNull,
    organizerEmail: field.strOrNull,
    organizerSelf: field.bool(false),
    recordingControlledByHost: field.bool(false),
    importedNoteId: field.strOrNull,
    status: field.str('upcoming'),
});

export const readMeetMeetings: (raw: unknown) => MeetMeetings = shapeOf({
    connection: readConnection,
    autoImport: field.bool(false),
    autoRecordConfig: field.bool(false),
    meetings: field.list(readMeetMeeting),
});

/**
 * The toggle's answer. A body without `effectiveRecord` (an older server)
 * falls back to what was asked, as the web does.
 */
export function readRecordAnswer(raw: unknown, asked: boolean): RecordAnswer {
    const effective = pick(raw, 'effectiveRecord');
    const autoRecording = pick(raw, 'autoRecordingConfig');
    return {
        effectiveRecord: typeof effective === 'boolean' ? effective : asked,
        overridden: pick(raw, 'overridden') === true,
        ...(typeof autoRecording === 'string' ? { autoRecordingConfig: autoRecording } : {}),
    };
}

const readRecording = shapeOf({
    name: field.str(''),
    path: field.str(''),
    size: field.numOrNull,
    lastModified: field.strOrNull,
    kind: field.str('audio'),
});

const readRooms: (raw: unknown) => TalkRoom[] = shapeListOf({
    token: field.str(''),
    name: field.strOrNull,
    recordings: field.list(readRecording),
});

export function readTalkRooms(raw: unknown): TalkRoom[] {
    return readRooms(pick(raw, 'rooms')).filter((room) => room.recordings.length > 0);
}

const readFiles: (raw: unknown) => NextcloudFile[] = shapeListOf({
    name: field.str(''),
    path: field.str(''),
    size: field.numOrNull,
    lastModified: field.strOrNull,
});

export function readNextcloudFiles(raw: unknown): NextcloudFile[] {
    return readFiles(pick(raw, 'items')).filter((file) => file.path);
}

const readMeetRows: (raw: unknown) => MeetRecording[] = shapeListOf({
    eventId: field.str(''),
    meetingCode: field.strOrNull,
    title: field.str(''),
    start: field.strOrNull,
    end: field.strOrNull,
    recordingState: field.oneOf(['available', 'processing', 'none'] as const, 'none'),
    importedNoteId: field.strOrNull,
});

export function readMeetRecordings(raw: unknown): { connection: MeetConnection; items: MeetRecording[] } {
    return { connection: readConnection(pick(raw, 'connection')), items: readMeetRows(pick(raw, 'items')) };
}

const readJobs: (raw: unknown) => MeetImportJob[] = shapeListOf({
    id: field.str(''),
    title: field.strOrNull,
    meetingStart: field.strOrNull,
    status: field.str(''),
    errorCode: field.strOrNull,
    transcriptionId: field.strOrNull,
});

export function readMeetImports(raw: unknown): MeetImportJob[] {
    return readJobs(pick(raw, 'items'));
}

/** What an import answers, with the job a background (Meet) import runs as. */
export interface ImportAnswer extends ImportResult {
    /** Set with `pending`: the job to follow on GET /gmeet-imports. */
    jobId: string | null;
}

/**
 * A note id, or — for a Meet import, which the server runs in the background
 * and answers 202 `{ jobId, status }` for — the job that will make the note.
 */
export function readImportResult(raw: unknown): ImportAnswer {
    const id = pick(raw, 'id');
    if (typeof id === 'string' && id) return { id, pending: false, jobId: null };
    const jobId = pick(raw, 'jobId');
    return typeof jobId === 'string' && jobId ? { id: null, pending: true, jobId } : { id: null, pending: false, jobId: null };
}

const readTeamsConnection: (raw: unknown) => TeamsConnection = shapeOf({
    microsoftConnected: field.bool(false),
    teamsScopesGranted: field.bool(false),
    hasMeetingWriteScope: field.bool(false),
    hasTranscriptScope: field.bool(false),
    needsReauth: field.bool(false),
});

const readTeamsMeeting = shapeOf({
    ...UPCOMING_BASE,
    eventId: field.str(''),
    seriesMasterId: field.strOrNull,
    organizerSelf: field.bool(false),
    recordingControlledByHost: field.bool(false),
    importedNoteId: field.strOrNull,
    status: field.str('upcoming'),
});

export const readTeamsMeetings: (raw: unknown) => TeamsMeetings = shapeOf({
    connection: readTeamsConnection,
    autoImport: field.bool(false),
    autoImportOrgOff: field.bool(false),
    autoRecordConfig: field.bool(false),
    meetings: field.list(readTeamsMeeting),
});

const readTeamsRows: (raw: unknown) => TeamsRecording[] = shapeListOf({
    eventId: field.str(''),
    title: field.str(''),
    start: field.strOrNull,
    end: field.strOrNull,
    recordingState: field.oneOf(['available', 'transcript_only', 'processing', 'none'] as const, 'none'),
    importedNoteId: field.strOrNull,
});

export function readTeamsRecordings(raw: unknown): { connection: TeamsConnection; items: TeamsRecording[] } {
    return { connection: readTeamsConnection(pick(raw, 'connection')), items: readTeamsRows(pick(raw, 'items')) };
}

const readTeamsSettingsFields = shapeOf({
    source: field.oneOf(['recording', 'transcript'] as const, 'recording'),
    autoImport: field.bool(false),
    autoRecordConfig: field.bool(false),
    language: field.str('nl'),
    lookbackHours: field.numOrNull,
});

/** GET /api/teams-notes-settings/user/me. The read-only blocks never go back in the PUT (its body is strict). */
export function readTeamsNotesUser(raw: unknown): TeamsNotesUser {
    const orgImport = pick(raw, 'orgImport');
    return {
        settings: readTeamsSettingsFields(raw),
        connection: readTeamsConnection(pick(raw, 'connection')),
        orgImportActive: pick(orgImport, 'active') === true,
    };
}
