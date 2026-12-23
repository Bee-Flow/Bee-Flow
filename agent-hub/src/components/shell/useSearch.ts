import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchSearch, useSearchQuery } from '../../api/queries/shellSearch';
import type { ChatScope, SearchAnswer, SearchHit } from '../../api/queries/shellSearch';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useToolboxSearchHits, type ToolboxSearchAccess } from './useToolboxSearch';

/**
 * The request half of the search overlay: debounce, the three answers, and
 * "Search older chats".
 *
 * THE THING THIS MUST NOT DO is answer "nothing found" when the truth is "we
 * could not look". So:
 *   failed  — the request itself failed: nothing at all was searched.
 *   answer  — what the server said, `errors` (kinds it could not search) included.
 *   null    — nothing asked yet (too short, or still waiting out the debounce).
 */

const DEBOUNCE_MS = 250;
/** Mirrors MIN_QUERY_LENGTH in server/routes/globalSearch.mts. */
export const MIN_QUERY_LENGTH = 2;

/** The term once it has rested for DEBOUNCE_MS; '' while the box is closed or too short. */
function useDebouncedTerm(active: boolean, trimmed: string): string {
    const [debounced, setDebounced] = useState<string>('');
    if (!active && debounced) setDebounced('');
    useEffect(() => {
        if (!active) return undefined;
        const timer = setTimeout(() => setDebounced(trimmed), DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [active, trimmed]);
    return debounced;
}

/**
 * Where to search: one project (`project`), how many hits per kind (`limit`, the result page), and which Toolbox kinds
 * this person may find (`toolbox`; not within a project).
 */
export interface SearchWhereOptions { project?: string | null; limit?: number; toolbox?: ToolboxSearchAccess | null }

/** The server's answer with the Toolbox kinds matched here added to it, as kinds that answered. */
function withToolbox(answer: SearchAnswer | null, toolbox: Record<string, SearchHit[]>): SearchAnswer | null {
    const kinds = Object.keys(toolbox);
    if (!answer || kinds.length === 0) return answer;
    return { ...answer, results: { ...answer.results, ...toolbox }, searched: [...(answer.searched || []), ...kinds] };
}

function useAnswer(isOpen: boolean, trimmed: string, where: SearchWhereOptions) {
    const active = isOpen && trimmed.length >= MIN_QUERY_LENGTH;
    const debounced = useDebouncedTerm(active, trimmed);
    const ready = active && debounced === trimmed;
    const query = useSearchQuery(debounced, ready, where);
    // Sticky until the next answer settles, so the notice does not flicker while retyping.
    const settled = ready && !query.isFetching && !query.isPlaceholderData;
    const [failedSticky, setFailedSticky] = useState<boolean>(false);
    if (!active && failedSticky) setFailedSticky(false);
    else if (settled && failedSticky !== query.isError) setFailedSticky(query.isError);
    const failed = active && failedSticky;
    const answer: SearchAnswer | null = active && !failed ? (query.data ?? null) : null;
    return { debounced, answer, failed, loading: active && !settled };
}

interface OlderState {
    hits: SearchHit[];
    scope: ChatScope | null;
    loading: boolean;
    failed: boolean;
}
const NO_OLDER: OlderState = { hits: [], scope: null, loading: false, failed: false };

/** "Search older chats": the next window of encrypted chats, added to what is shown. */
function useOlderChats(debounced: string, answer: SearchAnswer | null, project: string | null) {
    // Older chats belong to one term and one place: a new one starts again from the most recent ones.
    const [older, setOlder] = useState<OlderState>(NO_OLDER);
    useAdjustOnChange([debounced, project], () => setOlder(NO_OLDER));
    const chatScope: ChatScope | null = older.scope ?? answer?.scope?.chats ?? null;
    const loadOlder = useCallback(async () => {
        if (!chatScope?.truncated || older.loading || !debounced) return;
        setOlder((o) => ({ ...o, loading: true, failed: false }));
        try {
            const next = await fetchSearch(debounced, chatScope.nextOffset);
            setOlder((o) => ({ hits: [...o.hits, ...(next.results?.chats || [])], scope: next.scope?.chats ?? null, loading: false, failed: false }));
        } catch {
            setOlder((o) => ({ ...o, loading: false, failed: true }));
        }
    }, [chatScope, older.loading, debounced]);
    return { olderHits: older.hits, chatScope, olderLoading: older.loading, olderFailed: older.failed, loadOlder };
}

export function useSearch(isOpen: boolean, trimmed: string, where: SearchWhereOptions = {}) {
    const { debounced, answer: served, failed, loading } = useAnswer(isOpen, trimmed, where);
    const toolbox = useToolboxSearchHits(served ? debounced : '', where.project ? null : where.toolbox);
    const answer = useMemo(() => withToolbox(served, toolbox), [served, toolbox]);
    return { answer, loading, failed, ...useOlderChats(debounced, answer, where.project || null) };
}
