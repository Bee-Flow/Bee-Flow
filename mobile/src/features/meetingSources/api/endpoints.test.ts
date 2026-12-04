/**
 * The meeting-source calls: paths, bodies, and what a thin or odd payload
 * reads as. Every shape is the handler's in server/routes/transcriptions/
 * nextcloud.js and gmeet.js.
 */

import { api } from '@/core/api/client';

import {
    getNextcloudConnected,
    getTeamsNotesUser,
    importFromTeams,
    listTeamsImports,
    listTeamsMeetings,
    listTeamsRecordings,
    saveTeamsNotesUser,
    setTeamsRecord,
    importFromMeet,
    importFromNextcloud,
    listMeetImports,
    listMeetMeetings,
    listMeetRecordings,
    listNextcloudFiles,
    listTalkMeetings,
    listTalkRecordings,
    setMeetRecord,
    setTalkRecord,
} from './endpoints';

jest.mock('@/core/api/client', () => {
    const actual = jest.requireActual('@/core/api/client');
    return { ...actual, api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn() } };
});

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;
const patch = api.patch as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('upcoming meetings', () => {
    it('reads Talk meetings, keeping "unknown" apart from false', async () => {
        get.mockResolvedValue({
            recordingEnabled: true,
            recordingMode: 'video',
            meetings: [{ uid: 'u1', talkToken: 'tok', title: 'Standup', isModerator: null, status: 'weird' }],
        });
        const out = await listTalkMeetings();
        expect(get.mock.calls[0][0]).toBe('/api/transcriptions/talk-meetings');
        expect(out.postSummaryBack).toBeUndefined();
        expect(out.meetings[0]).toMatchObject({ talkToken: 'tok', isModerator: null, status: 'upcoming', excluded: false });
    });

    it('reads Meet meetings with their connection', async () => {
        get.mockResolvedValue({
            connection: { googleConnected: true, meetScopesGranted: false },
            autoImport: true,
            meetings: [{ eventId: 'e1', title: 'Sync', excluded: true, importedNoteId: 'n1' }],
        });
        const out = await listMeetMeetings();
        expect(out.connection).toEqual({
            googleConfigured: false,
            googleConnected: true,
            meetScopesGranted: false,
            hasSettingsScope: false,
            needsReauth: false,
        });
        expect(out.meetings[0]).toMatchObject({ eventId: 'e1', excluded: true, importedNoteId: 'n1' });
    });

    it('reads whether the installation has Google set up; a missing field reads as not configured', async () => {
        get.mockResolvedValue({ connection: { googleConfigured: true, googleConnected: false }, meetings: [] });
        expect((await listMeetMeetings()).connection.googleConfigured).toBe(true);
        get.mockResolvedValue({ connection: { googleConfigured: 'yes', googleConnected: false }, meetings: [] });
        expect((await listMeetMeetings()).connection.googleConfigured).toBe(false);
    });

    it('reads whether the account has Nextcloud connected from the Talk settings; only true counts', async () => {
        get.mockResolvedValue({ nextcloudConnected: true, recordingEnabled: false });
        expect(await getNextcloudConnected()).toBe(true);
        expect(get.mock.calls[0][0]).toBe('/api/talk-notes-settings/user/me');
        for (const raw of [{ nextcloudConnected: false }, { nextcloudConnected: 'true' }, {}, null]) {
            get.mockResolvedValue(raw);
            expect(await getNextcloudConnected()).toBe(false);
        }
    });

    it('switches a Talk meeting and reads the effective answer', async () => {
        patch.mockResolvedValue({ ok: true, record: true, effectiveRecord: false, overridden: true });
        expect(await setTalkRecord('a b', true, 'uid-1')).toEqual({ effectiveRecord: false, overridden: true });
        expect(patch).toHaveBeenCalledWith(
            '/api/transcriptions/talk-meetings/a%20b',
            { record: true, eventUid: 'uid-1' },
            { retry: false },
        );
    });

    it('falls back to what was asked when an older server does not say', async () => {
        patch.mockResolvedValue({ ok: true });
        expect(await setMeetRecord('e1', false, null)).toEqual({ effectiveRecord: false, overridden: false });
        expect(patch.mock.calls[0][1]).toEqual({ record: false });
    });
});

describe('recordings to import', () => {
    it('drops Talk rooms without recordings', async () => {
        get.mockResolvedValue({
            rooms: [
                { token: 't1', name: 'Board', recordings: [{ name: 'a.ogg', path: '/Talk/t1/a.ogg', kind: 'audio' }] },
                { token: 't2', recordings: [] },
            ],
        });
        const rooms = await listTalkRecordings();
        expect(rooms).toHaveLength(1);
        expect(rooms[0]).toMatchObject({ token: 't1', name: 'Board' });
    });

    it('asks for one Nextcloud folder', async () => {
        get.mockResolvedValue({ items: [{ name: 'memo.m4a', path: '/Recordings/memo.m4a', size: 12 }, { name: 'x' }] });
        const files = await listNextcloudFiles('/Recordings');
        expect(files).toEqual([{ name: 'memo.m4a', path: '/Recordings/memo.m4a', size: 12, lastModified: null }]);
        expect(get).toHaveBeenCalledWith('/api/transcriptions/nextcloud-audio-files', {
            signal: undefined,
            query: { folder: '/Recordings' },
        });
    });

    it('reads Meet recordings and import jobs', async () => {
        get.mockResolvedValueOnce({ connection: { meetScopesGranted: true }, items: [{ eventId: 'e1', recordingState: '?' }] });
        const recordings = await listMeetRecordings();
        expect(recordings.items[0]?.recordingState).toBe('none');
        get.mockResolvedValueOnce({ items: [{ id: 'j1', status: 'ingested', transcriptionId: 'n1' }] });
        expect((await listMeetImports())[0]).toMatchObject({ id: 'j1', transcriptionId: 'n1', errorCode: null });
    });
});

describe('imports', () => {
    it('imports a Nextcloud file with the long deadline and no retry', async () => {
        post.mockResolvedValue({ id: 'n1', title: 'memo' });
        expect(await importFromNextcloud('/Recordings/memo.m4a', 'memo')).toEqual({ id: 'n1', pending: false, jobId: null });
        expect(post).toHaveBeenCalledWith(
            '/api/transcriptions/from-nextcloud',
            { nextcloud_path: '/Recordings/memo.m4a', title: 'memo' },
            { retry: false, timeoutMs: 600_000 },
        );
    });

    it('reads a 202 from Meet as a pending job to follow', async () => {
        post.mockResolvedValue({ jobId: 'j1', status: 'pending' });
        expect(await importFromMeet({ eventId: 'e1', meetingCode: 'abc-defg-hij', title: 'Sync' })).toEqual({
            id: null,
            pending: true,
            jobId: 'j1',
        });
        expect(post.mock.calls[0][1]).toEqual({ event_id: 'e1', meeting_code: 'abc-defg-hij', title: 'Sync' });
    });
});

describe('Microsoft Teams', () => {
    it('reads Teams meetings with their connection and the org switch', async () => {
        get.mockResolvedValue({
            connection: { microsoftConnected: true, teamsScopesGranted: true, hasMeetingWriteScope: false },
            autoImport: true,
            autoImportOrgOff: false,
            meetings: [{ eventId: 'e1', seriesMasterId: 's1', title: 'Sync', organizerSelf: true, status: 'upcoming' }],
        });
        const out = await listTeamsMeetings();
        expect(get.mock.calls[0][0]).toBe('/api/transcriptions/teams-meetings');
        expect(out.connection).toEqual({
            microsoftConnected: true,
            teamsScopesGranted: true,
            hasMeetingWriteScope: false,
            hasTranscriptScope: false,
            needsReauth: false,
        });
        expect(out.meetings[0]).toMatchObject({ eventId: 'e1', seriesMasterId: 's1', organizerSelf: true, excluded: false });
    });

    it('switches one meeting by event id, once, with its series master', async () => {
        patch.mockResolvedValue({ ok: true, effectiveRecord: false, overridden: true, autoRecordingConfig: 'unset' });
        const answer = await setTeamsRecord('ev 1', true, 'master');
        expect(patch).toHaveBeenCalledWith('/api/transcriptions/teams-meetings/ev%201', { record: true, seriesMasterId: 'master' }, { retry: false });
        expect(answer).toEqual({ effectiveRecord: false, overridden: true, autoRecordingConfig: 'unset' });
    });

    it('lists recent recordings including transcript-only ones, and the jobs', async () => {
        get.mockResolvedValueOnce({
            connection: { microsoftConnected: true },
            items: [{ eventId: 'e', title: 'T', recordingState: 'transcript_only', importedNoteId: null }, { eventId: 'f', recordingState: 'odd' }],
        });
        const out = await listTeamsRecordings();
        expect(out.items.map((i) => i.recordingState)).toEqual(['transcript_only', 'none']);
        get.mockResolvedValueOnce({ items: [{ id: 'j1', status: 'ingested', transcriptionId: 'n1' }] });
        expect((await listTeamsImports())[0]).toMatchObject({ id: 'j1', transcriptionId: 'n1' });
        expect(get.mock.calls[1][0]).toBe('/api/transcriptions/teams-imports');
    });

    it('imports a meeting: the note, or the job to follow, never retried', async () => {
        post.mockResolvedValueOnce({ jobId: 'job1', status: 'pending' });
        expect(await importFromTeams({ eventId: 'e1' })).toEqual({ id: null, pending: true, jobId: 'job1' });
        expect(post).toHaveBeenCalledWith('/api/transcriptions/from-teams', { event_id: 'e1' }, expect.objectContaining({ retry: false }));
        post.mockResolvedValueOnce({ id: 'n9', dedup: true });
        expect((await importFromTeams({ eventId: 'e1' })).id).toBe('n9');
    });

    it('reads the settings and sends back only the settings, whole', async () => {
        get.mockResolvedValue({
            source: 'transcript',
            autoImport: true,
            language: 'de',
            lookbackHours: 24,
            connection: { microsoftConnected: true },
            orgImport: { active: true },
            adminName: 'x',
        });
        const user = await getTeamsNotesUser();
        expect(user.settings).toEqual({ source: 'transcript', autoImport: true, autoRecordConfig: false, language: 'de', lookbackHours: 24 });
        expect(user.orgImportActive).toBe(true);
        await saveTeamsNotesUser(user.settings);
        expect((api.put as jest.Mock).mock.calls[0]).toEqual(['/api/teams-notes-settings/user/me', user.settings, { retry: false }]);
    });
});
