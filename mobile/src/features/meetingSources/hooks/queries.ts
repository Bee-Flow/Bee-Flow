/** Meeting-source reads. Screens call these rather than useQuery. */

import { useQuery } from '@tanstack/react-query';

import {
    getNextcloudConnected,
    getTeamsNotesUser,
    listMeetImports,
    listMeetMeetings,
    listMeetRecordings,
    listNextcloudFiles,
    listTalkMeetings,
    listTalkRecordings,
    listTeamsImports,
    listTeamsMeetings,
    listTeamsRecordings,
} from '../api/endpoints';
import { sourceKeys } from '../api/keys';
import type { MeetImportJob } from '../model/types';

/*
 * Every one of these asks a third party (Nextcloud or Google) on the server's
 * side, so none of them refetches on its own: they load when their screen
 * opens and again on pull-to-refresh. A failed provider is an answer to show,
 * not a request to hammer, so no retry either.
 */
const ON_DEMAND = { retry: false, staleTime: 60_000, refetchOnWindowFocus: false } as const;

export function useTalkMeetings(enabled = true) {
    return useQuery({ queryKey: sourceKeys.talkMeetings, queryFn: ({ signal }) => listTalkMeetings(signal), enabled, ...ON_DEMAND });
}

export function useMeetMeetings(enabled = true) {
    return useQuery({ queryKey: sourceKeys.meetMeetings, queryFn: ({ signal }) => listMeetMeetings(signal), enabled, ...ON_DEMAND });
}

/** Whether the account has Nextcloud connected; `data` stays undefined while unknown or after a failure. */
export function useNextcloudConnected(enabled = true) {
    return useQuery({ queryKey: sourceKeys.nextcloudConnected, queryFn: ({ signal }) => getNextcloudConnected(signal), enabled, ...ON_DEMAND });
}

export function useTalkRecordings(enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.talkRecordings,
        queryFn: ({ signal }) => listTalkRecordings(signal),
        enabled,
        ...ON_DEMAND,
    });
}

export function useNextcloudFiles(folder: string, enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.nextcloudFiles(folder),
        queryFn: ({ signal }) => listNextcloudFiles(folder, signal),
        enabled: enabled && Boolean(folder),
        ...ON_DEMAND,
    });
}

export function useMeetRecordings(enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.meetRecordings,
        queryFn: ({ signal }) => listMeetRecordings(signal),
        enabled,
        ...ON_DEMAND,
    });
}

export function useMeetImports(enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.meetImports,
        queryFn: ({ signal }) => listMeetImports(signal),
        enabled,
        ...ON_DEMAND,
    });
}

/** How often a followed Meet import is asked about while it runs. */
export const MEET_IMPORT_POLL_MS = 3000;

/**
 * One Meet import the person just started, read from GET /gmeet-imports:
 * the job row, `null` once the list no longer has it, `undefined` until the
 * first read. Unlike the lists above this one does poll, but only while the
 * job runs (`keepPolling`), and stops by itself once it is done, failed or
 * waiting for Google.
 */
export function useMeetImportJob(
    follow: { jobId: string; attempt: number } | null,
    keepPolling: (job: MeetImportJob | null | undefined) => boolean,
    source: 'gmeet' | 'teams' = 'gmeet',
) {
    const keyOf = source === 'teams' ? sourceKeys.teamsImportJob : sourceKeys.meetImportJob;
    const list = source === 'teams' ? listTeamsImports : listMeetImports;
    return useQuery<MeetImportJob | null>({
        queryKey: keyOf(follow?.jobId ?? '', follow?.attempt ?? 0),
        queryFn: async ({ signal }) => (await list(signal)).find((job) => job.id === follow?.jobId) ?? null,
        enabled: follow !== null,
        retry: false,
        gcTime: 0,
        refetchOnWindowFocus: false,
        refetchInterval: (query) => (keepPolling(query.state.data) ? MEET_IMPORT_POLL_MS : false),
    });
}

export function useTeamsMeetings() {
    return useQuery({ queryKey: sourceKeys.teamsMeetings, queryFn: ({ signal }) => listTeamsMeetings(signal), ...ON_DEMAND });
}

export function useTeamsRecordings(enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.teamsRecordings,
        queryFn: ({ signal }) => listTeamsRecordings(signal),
        enabled,
        ...ON_DEMAND,
    });
}

export function useTeamsImports(enabled: boolean) {
    return useQuery({
        queryKey: sourceKeys.teamsImports,
        queryFn: ({ signal }) => listTeamsImports(signal),
        enabled,
        ...ON_DEMAND,
    });
}

/**
 * The person's own Teams settings and connection. A refusal means Meeting
 * Notes is not available to this account, and the screen then says so.
 */
export function useTeamsNotesUser() {
    return useQuery({ queryKey: sourceKeys.teamsSettings, queryFn: ({ signal }) => getTeamsNotesUser(signal), retry: false, staleTime: 60_000 });
}
