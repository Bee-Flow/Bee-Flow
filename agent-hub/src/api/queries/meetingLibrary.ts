// The Meeting Notes reads that feed the library: the notes themselves, the tag
// vocabulary, and the summary templates (personal and organisation-wide).

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as api from '../transcriptionsApi';

const meetingLibraryKeys = {
    all: ['meeting-library'] as const,
    notes: () => ['meeting-library', 'notes'] as const,
    tags: () => ['meeting-library', 'tags'] as const,
    templates: () => ['meeting-library', 'templates'] as const,
    orgTemplates: () => ['meeting-library', 'org-templates'] as const,
};

/** The cache key of the notes list, for the local edits the library makes (rename, delete, upsert). */
export const meetingNotesKey = meetingLibraryKeys.notes();

type Note = Awaited<ReturnType<typeof api.listTranscriptions>>[number];

/**
 * The library's notes: EVERY note the caller may read (listTranscriptions walks
 * the server's pages), so search and the tag filter see the same population the
 * tag chips count. While any note is still transcribing (an async
 * pipeline) the list re-reads itself every 4 s, so a spinner flips to the
 * finished note without a manual refresh; the interval stops with the last
 * processing note.
 */
export function useTranscriptionsQuery(enabled = true) {
    return useQuery({
        queryKey: meetingNotesKey,
        enabled,
        queryFn: () => api.listTranscriptions(),
        staleTime: 0,
        retry: false,
        refetchInterval: (query) => ((query.state.data as Note[] | undefined)?.some((n) => n.status === 'processing') ? 4000 : false),
    });
}

/** A meeting whose recording is being transcribed now. */
export interface TranscribingMeeting { id: string; title: string | null; projectId: string | null }

/** How many of the newest notes are looked at for one that is still transcribing: a recording just made is among them. */
const TRANSCRIBING_WINDOW = 30;

/**
 * The meetings being transcribed now, for the notifications drawer's "Running" group: one request for the
 * newest notes (not the library's walk over every page), read again every 4 s while one is still processing.
 * A refusal (no Meetings for this person) is simply nothing running.
 */
export function useTranscribingMeetingsQuery(enabled: boolean) {
    return useQuery({
        queryKey: [...meetingLibraryKeys.all, 'transcribing'] as const,
        enabled,
        staleTime: 0,
        retry: false,
        queryFn: async (): Promise<TranscribingMeeting[]> => {
            const notes: Note[] = await api.listTranscriptions({ limit: TRANSCRIBING_WINDOW });
            return notes.filter((n) => n && n.status === 'processing' && typeof n.id === 'string').map((n) => ({
                id: n.id as string,
                title: typeof n.title === 'string' && n.title.trim() ? n.title : null,
                projectId: typeof n.projectId === 'string' && n.projectId ? n.projectId : null,
            }));
        },
        refetchInterval: (query) => (query.state.data?.length ? 4000 : false),
    });
}

interface RawTagCount { tag: string; count: number | string }

/** `GET /api/transcriptions/tags`: counts over EVERY note the caller may read. An unreadable answer is null (the chips fall back to the rows on screen). */
export function useMeetingTagCountsQuery(refreshKey: number) {
    return useQuery({
        queryKey: [...meetingLibraryKeys.tags(), refreshKey],
        queryFn: async (): Promise<{ tag: string; count: number }[] | null> => {
            try {
                const list = await api.listTranscriptionTags();
                return list
                    .filter((r: RawTagCount) => r && typeof r.tag === 'string' && r.tag)
                    .map((r: RawTagCount) => ({ tag: r.tag, count: Number(r.count) || 0 }));
            } catch {
                return null;
            }
        },
        staleTime: 0,
        retry: false,
        placeholderData: keepPreviousData,
    });
}

/** The caller's summary templates (builtins plus personal). A refusal means Meeting Notes is not available: the query errors. */
export function useSummaryTemplatesQuery() {
    return useQuery({
        queryKey: meetingLibraryKeys.templates(),
        queryFn: () => api.listSummaryTemplates(),
        staleTime: 0,
        retry: false,
    });
}

/** The organisation's and groups' summary templates, with the builtins (those are best-effort). */
export function useOrgSummaryTemplatesQuery() {
    return useQuery({
        queryKey: meetingLibraryKeys.orgTemplates(),
        queryFn: async () => {
            const [orgData, list] = await Promise.all([
                api.listOrgSummaryTemplates(),
                api.listSummaryTemplates().catch(() => null),
            ]);
            return { org: orgData, builtins: list?.builtins ?? null };
        },
        staleTime: 0,
        retry: false,
    });
}

/** How many meetings the menu's list holds: the newest ones, in one request. */
const MENU_LIST_SIZE = 50;

/** The newest meetings, for the list that opens beside the menu's Meetings row; read when it opens. */
export function useNewestMeetingsQuery(enabled: boolean) {
    return useQuery({
        queryKey: [...meetingNotesKey, 'newest', MENU_LIST_SIZE],
        enabled,
        queryFn: async () => (await api.listTranscriptions({ limit: MENU_LIST_SIZE })) as Array<{ id: string; title?: string | null }>,
        staleTime: 30_000,
        retry: false,
    });
}

/**
 * Every meeting this person may read, when one request holds them all; null while that is unknown, and when there
 * are more than the request holds (then nothing can be said about a meeting that is not among the newest).
 */
export function useWholeMeetingList(enabled: boolean) {
    const { data } = useNewestMeetingsQuery(enabled);
    return data && data.length < MENU_LIST_SIZE ? data : null;
}
