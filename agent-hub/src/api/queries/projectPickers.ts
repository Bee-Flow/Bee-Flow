// What the caller can add to a project: their own documents, notebooks, meetings and templates, and the knowledge
// bases they may read. The pickers' lists are searched and paged by the server; the others are read to the last page.

import { keepPreviousData, useInfiniteQuery, useQuery, type InfiniteData, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { apiClient } from '../client';

/** One of the caller's documents, as the document library lists it. */
export interface MyDocument {
    id: string;
    name: string;
    docType?: string;
    userId?: string;
    projectId?: string | null;
    updatedAt?: string;
}

/** One of the caller's notebooks, as the notebook library lists it. */
export interface MyNotebook {
    id: string;
    name: string;
    projectId?: string | null;
    lastActivityAt?: string | null;
    updatedAt?: string;
}

/** A meeting the caller may read; only `isOwner` ones can be filed. */
export interface MyMeeting {
    id: string;
    title?: string;
    isOwner?: boolean;
    projectId?: string | null;
    status?: string;
    durationSeconds?: number | null;
    createdAt?: string;
    /** Published to the organisation or to groups, or shared with people: it cannot be filed in a project. */
    isPublished?: boolean;
    sharedGroups?: string[];
    sharedWith?: string[];
}

/** A knowledge base the caller may read (raw row from GET /api/kb). */
export interface ReadableKnowledgeBase {
    id: string;
    name: string;
    description?: string | null;
    organization_id?: string | null;
    source_kind?: string | null;
}

const contentKeys = {
    mine: (what: 'documents' | 'notebooks' | 'meetings' | 'knowledge-bases' | 'templates') => ['project-content', 'mine', what] as const,
};

interface Page<T> { items: T[]; next: number | null }

/** A list read page by page (a picker's "Show more"); the search is the server's, so it finds what is not loaded yet. */
export type PagedQuery<T> = UseInfiniteQueryResult<InfiniteData<Page<T>>, Error>;

const PICKER_PAGE = 100;

/** Every page of a list the server pages. */
async function everyPage<T>(read: (offset: number) => Promise<T[]>): Promise<T[]> {
    const items: T[] = [];
    for (let offset = 0; ; offset += PICKER_PAGE) {
        const page = await read(offset);
        items.push(...page);
        if (page.length < PICKER_PAGE) return items;
    }
}

function usePaged<T>(key: readonly unknown[], enabled: boolean, read: (offset: number, signal: AbortSignal) => Promise<T[]>): PagedQuery<T> {
    return useInfiniteQuery<Page<T>, Error, InfiniteData<Page<T>>, readonly unknown[], number>({
        queryKey: key,
        enabled,
        initialPageParam: 0,
        queryFn: async ({ pageParam, signal }) => {
            const items = await read(pageParam, signal);
            return { items, next: items.length < PICKER_PAGE ? null : pageParam + PICKER_PAGE };
        },
        getNextPageParam: (last) => last.next,
        // What was found stays on screen while the next search runs.
        placeholderData: keepPreviousData,
    });
}

/** The caller's own documents, notebooks left out (they are moved as notebooks). */
export function useMyDocumentPages(enabled: boolean, search = '') {
    return usePaged<MyDocument>([...contentKeys.mine('documents'), search], enabled, async (offset, signal) => {
        const body = await apiClient.get<{ documents?: MyDocument[] }>('/api/studio-documents', {
            signal, query: { kind: 'document', sort: 'updated', mine: '1', notebooks: '0', limit: PICKER_PAGE, offset, ...(search ? { query: search } : {}) },
        });
        return Array.isArray(body?.documents) ? body!.documents! : [];
    });
}

/** Every document the caller may read (their own, and what is shared with them). */
export function useMyDocumentsQuery(enabled: boolean) {
    return useQuery<MyDocument[], Error>({
        queryKey: [...contentKeys.mine('documents'), 'readable'],
        enabled,
        queryFn: ({ signal }) => everyPage(async (offset) => {
            const body = await apiClient.get<{ documents?: MyDocument[] }>('/api/studio-documents', {
                signal, query: { kind: 'document', sort: 'updated', limit: PICKER_PAGE, offset },
            });
            return Array.isArray(body?.documents) ? body!.documents! : [];
        }),
    });
}

/** One of the caller's own (or team) document templates. */
export interface MyTemplate { id: string; name: string; docType?: string }

export interface MyTemplates {
    templates: MyTemplate[];
    /** Whether the reader may make a spreadsheet at all (the server says). */
    spreadsheets: boolean;
}

/** The caller's templates, with what the same answer says about spreadsheets. A spreadsheet is no template to copy. */
export function useMyTemplatesQuery(enabled: boolean) {
    return useQuery<MyTemplates, Error>({
        queryKey: contentKeys.mine('templates'),
        enabled,
        queryFn: async ({ signal }) => {
            let spreadsheets = false;
            // Every template, not the first page of them: one that is not offered cannot be used.
            const rows = await everyPage(async (offset) => {
                const body = await apiClient.get<{ documents?: MyTemplate[]; spreadsheets?: boolean }>('/api/studio-documents', {
                    signal, query: { kind: 'template', sort: 'updated', limit: PICKER_PAGE, offset },
                });
                spreadsheets = body?.spreadsheets === true;
                return Array.isArray(body?.documents) ? body!.documents! : [];
            });
            return { templates: rows.filter(d => d.docType !== 'spreadsheet'), spreadsheets };
        },
    });
}

export function useMyNotebookPages(enabled: boolean, search = '') {
    return usePaged<MyNotebook>([...contentKeys.mine('notebooks'), search], enabled, async (offset, signal) => {
        const body = await apiClient.get<{ notebooks?: MyNotebook[] }>('/api/notebooks', {
            signal, query: { sort: 'activity', limit: PICKER_PAGE, offset, ...(search ? { search } : {}) },
        });
        return Array.isArray(body?.notebooks) ? body!.notebooks! : [];
    });
}

/** Only the caller's OWN meetings: a meeting someone published to the org
 *  can be read, but only its owner may file it into a project. */
export function useMyMeetingsQuery(enabled: boolean) {
    return useQuery<MyMeeting[], Error>({
        queryKey: contentKeys.mine('meetings'),
        enabled,
        queryFn: async ({ signal }) => {
            const rows = await everyPage(async (offset) => {
                const body = await apiClient.get<{ transcriptions?: MyMeeting[] }>('/api/transcriptions', { signal, query: { limit: PICKER_PAGE, offset } });
                return Array.isArray(body?.transcriptions) ? body!.transcriptions! : [];
            });
            return rows.filter(m => m.isOwner !== false);
        },
    });
}

export function useReadableKnowledgeBasesQuery(enabled: boolean) {
    return useQuery<ReadableKnowledgeBase[], Error>({
        queryKey: contentKeys.mine('knowledge-bases'),
        enabled,
        queryFn: async ({ signal }) => {
            const rows = await apiClient.get<ReadableKnowledgeBase[]>('/api/kb', { signal });
            return Array.isArray(rows) ? rows : [];
        },
    });
}
