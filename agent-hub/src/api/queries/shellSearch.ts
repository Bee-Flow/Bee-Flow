// The search overlay's request: GET /api/search?q= (server/routes/globalSearch.mts),
// the one search behind Ctrl+K in the hub, a project and Studio. The caller
// debounces the term and passes `enabled` only for a term long enough to ask;
// a non-ok answer or a network failure rejects (the overlay renders that as
// "Search is not available", never as an empty result).

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { API_BASE, authFetch } from '../../utils/helpers';

/** One hit of the search: `id` and `name` always, the rest per kind. */
export interface SearchHit {
    id: string;
    name?: string;
    snippet?: string | null;
    /** Chats: 'title' when the title matched, else who wrote the matching message. */
    matchRole?: string;
    /** Chats: 'agent' | 'direct' (own), 'project' (a project's team chat), 'shared' (shared into a project). */
    chatKind?: string;
    threadType?: string | null;
    agentId?: string | null;
    agentName?: string | null;
    agentAvatar?: string | null;
    modelTier?: string | null;
    updatedAt?: string | null;
    projectId?: string | null;
    projectName?: string | null;
    /** Meetings: where the term was found (title, notes, transcript). */
    matchIn?: string;
    /** Project items: task, document, notebook, meeting, file. */
    itemType?: string;
    /** Documents: the document type ('notebook' for a notebook). */
    docType?: string | null;
    avatar?: string | null;
}

/** How far the chat search read under encryption; null when it was not involved. */
export interface ChatScope {
    encrypted: boolean;
    scanned: number;
    truncated: boolean;
    nextOffset: number;
}

/** The six scopes the search always shows, with their counts (server usecases/globalSearchMerge.mts). */
export type SearchScopeKey = 'all' | 'chats' | 'meetings' | 'documents' | 'projects' | 'tasks';
export type ScopeCounts = Record<SearchScopeKey, number>;

/** What GET /api/search answers. */
export interface SearchAnswer {
    query?: string;
    results?: Record<string, SearchHit[]>;
    /** Matches per kind before the list was cut. */
    counts?: Record<string, number>;
    /** Matches per scope, zeros included. */
    scopes?: ScopeCounts;
    /** Kinds that could not be searched. */
    errors?: string[];
    /** Kinds that answered. */
    searched?: string[];
    tooShort?: boolean;
    scope?: {
        chats?: ChatScope | null;
        projects?: { scanned: number; total: number } | null;
        /** The project the search was narrowed to. */
        project?: { id: string; name: string } | null;
    };
}

export interface SearchOptions {
    /** Where the next window of older chats starts (chats only). */
    older?: number;
    /** Search within this one project. */
    project?: string | null;
    /** Hits per kind (the result page asks for more). */
    limit?: number;
}

/** One request. */
export async function fetchSearch(term: string, options: SearchOptions | number = {}): Promise<SearchAnswer> {
    const { older = 0, project = null, limit = 0 } = typeof options === 'number' ? { older: options } : options;
    const qs = `q=${encodeURIComponent(term)}${older > 0 ? `&older=${older}` : ''}${project ? `&project=${encodeURIComponent(project)}` : ''}${limit > 0 ? `&limit=${limit}` : ''}`;
    const res = await authFetch(`${API_BASE}/api/search?${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

export function useSearchQuery(term: string, enabled: boolean, scope: { project?: string | null; limit?: number } = {}) {
    const project = scope.project || null;
    const limit = scope.limit || 0;
    return useQuery<SearchAnswer, Error>({
        queryKey: ['shell', 'search', term, project, limit] as const,
        enabled,
        queryFn: () => fetchSearch(term, { project, limit }),
        // The previous answer stays on screen until the new one lands.
        placeholderData: keepPreviousData,
        staleTime: 0,
        retry: false,
    });
}
