import { useEffect, useRef } from 'react';
import { useActiveCoworkCountQuery, type SidebarCoworkCounts } from '@/api/queries/shellSidebar';

const NONE: SidebarCoworkCounts = { active: 0, running: 0, waiting: 0 };

/**
 * What Cowork is doing for this person: the Cowork row counts what waits for
 * them, the footer says how much is running. Counted from /api/cowork, not
 * /api/ai-tasks: prompt tasks were migrated into cowork.
 *
 * Re-read whenever the user leaves or enters a page (`currentPage` changes),
 * so create / pause / delete over there is reflected when they come back.
 */
export function useActiveCoworkCount(currentPage: string | undefined): SidebarCoworkCounts {
    const { data, refetch } = useActiveCoworkCountQuery();
    const lastPage = useRef(currentPage);
    useEffect(() => {
        if (lastPage.current === currentPage) return;
        lastPage.current = currentPage;
        void refetch();
    }, [currentPage, refetch]);
    return data ?? NONE;
}
