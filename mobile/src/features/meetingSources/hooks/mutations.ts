/**
 * Meeting-source writes: the per-meeting record switches and the imports.
 *
 * A switch flips at once (optimistic), then takes the server's EFFECTIVE
 * answer, not an echo of the request: one "off" always wins — an org-wide
 * rule, or the other id space of the same meeting — so asking for "on" can
 * come back "off". The web used to show "Record" until the next load; the
 * row here settles on what will really happen, and the screen says why.
 */

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { importFromMeet, importFromNextcloud, importFromTeams, saveTeamsNotesUser, setMeetRecord, setTalkRecord, setTeamsRecord } from '../api/endpoints';
import { importMutationKeys, sourceKeys } from '../api/keys';
import { applyRecordAnswer } from '../model/rows';
import type { MeetMeeting, MeetRecording, RecordAnswer, TalkMeeting, TeamsMeeting, TeamsNotesSettings, TeamsRecording } from '../model/types';

type WithMeetings<M> = { meetings: M[] };

function patchMeetings<M>(
    queryClient: QueryClient,
    key: readonly unknown[],
    match: (m: M) => boolean,
    change: (m: M) => M,
): void {
    queryClient.setQueryData<WithMeetings<M>>(key, (data) =>
        data ? { ...data, meetings: data.meetings.map((m) => (match(m) ? change(m) : m)) } : data,
    );
}

interface ToggleSpec<M extends TalkMeeting | MeetMeeting | TeamsMeeting> {
    key: readonly unknown[];
    same: (a: M, b: M) => boolean;
    write: (m: M, record: boolean) => Promise<RecordAnswer>;
}

function useToggle<M extends TalkMeeting | MeetMeeting | TeamsMeeting>(spec: ToggleSpec<M>) {
    const queryClient = useQueryClient();
    return useMutation({
        // `excluded` → the person is switching it ON.
        mutationFn: (m: M) => spec.write(m, m.excluded),
        onMutate: (m: M) => {
            patchMeetings<M>(queryClient, spec.key, (x) => spec.same(x, m), (x) => ({ ...x, excluded: !m.excluded }));
        },
        onSuccess: (answer: RecordAnswer, m: M) => {
            patchMeetings<M>(queryClient, spec.key, (x) => spec.same(x, m), (x) => applyRecordAnswer(x, answer.effectiveRecord));
        },
        // Put the list back the way the server has it.
        onError: () => void queryClient.invalidateQueries({ queryKey: spec.key }),
    });
}

export function useToggleTalkRecord() {
    return useToggle<TalkMeeting>({
        key: sourceKeys.talkMeetings,
        same: (a, b) => a.talkToken === b.talkToken,
        write: (m, record) => setTalkRecord(m.talkToken, record, m.uid),
    });
}

export function useToggleMeetRecord() {
    return useToggle<MeetMeeting>({
        key: sourceKeys.meetMeetings,
        same: (a, b) => a.eventId === b.eventId,
        write: (m, record) => setMeetRecord(m.eventId, record, m.meetingCode),
    });
}

export function useToggleTeamsRecord() {
    return useToggle<TeamsMeeting>({
        key: sourceKeys.teamsMeetings,
        same: (a, b) => a.eventId === b.eventId,
        write: (m, record) => setTeamsRecord(m.eventId, record, m.seriesMasterId),
    });
}

/**
 * A Nextcloud file (Talk recording or any audio) into Meeting Notes. Keyed, so
 * a screen mounted while it runs can see it (useImportFlow).
 */
export function useImportFromNextcloud(onDone: () => void) {
    return useMutation({
        mutationKey: importMutationKeys.nextcloud,
        mutationFn: ({ path, title }: { path: string; title: string }) => importFromNextcloud(path, title),
        onSuccess: onDone,
    });
}

/**
 * A Meet recording into Meeting Notes. The server answers 202 with the job it
 * runs in the background (useImportFlow follows it); both lists are re-read
 * so the jobs footer shows it running.
 */
export function useImportFromMeet(onDone: () => void) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (recording: MeetRecording) => importFromMeet(recording),
        onSuccess: () => {
            onDone();
            void queryClient.invalidateQueries({ queryKey: sourceKeys.meetRecordings });
            void queryClient.invalidateQueries({ queryKey: sourceKeys.meetImports });
        },
    });
}

/** A finished Teams meeting into Meeting Notes: the note, or a background job the screen follows. */
export function useImportFromTeams(onDone: () => void) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (recording: TeamsRecording) => importFromTeams(recording),
        onSuccess: () => {
            onDone();
            void queryClient.invalidateQueries({ queryKey: sourceKeys.teamsRecordings });
            void queryClient.invalidateQueries({ queryKey: sourceKeys.teamsImports });
        },
    });
}

/** Saves the whole settings body, then re-reads it. */
export function useSaveTeamsNotes() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (settings: TeamsNotesSettings) => saveTeamsNotesUser(settings),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: sourceKeys.teamsSettings }),
    });
}
