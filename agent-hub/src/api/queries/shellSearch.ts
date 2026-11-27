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
    projectId?: string;
    projectName?: string;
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

/** What GET /api/search answers. */
export interface SearchAnswer {
    query?: string;
    results?: Record<string, SearchHit[]>;
    /** Kinds that could not be searched. */
    errors?: string[];
    /** Kinds that answered. */
    searched?: string[];
    tooShort?: boolean;
    scope?: { chats?: ChatScope | null; projects?: { scanned: number; total: number } | null };
}

/** One request; `older` is where the next window of older chats starts (chats only). */
export async function fetchSearch(term: string, older = 0): Promise<SearchAnswer> {
    const qs = `q=${encodeURIComponent(term)}${older > 0 ? `&older=${older}` : ''}`;
    const res = await authFetch(`${API_BASE}/api/search?${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

export function useSearchQuery(term: string, enabled: boolean) {
    return useQuery<SearchAnswer, Error>({
        queryKey: ['shell', 'search', term] as const,
        enabled,
        queryFn: () => fetchSearch(term),
        // The previous answer stays on screen until the new one lands.
        placeholderData: keepPreviousData,
        staleTime: 0,
        retry: false,
    });
}
