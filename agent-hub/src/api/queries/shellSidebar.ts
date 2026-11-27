// Sidebar reads: what Cowork is doing for this person, for the Cowork row's
// count ("waiting for you") and the footer's "n running" line. A non-ok answer
// or a network failure is swallowed (the counts keep their last value), so the
// queryFn rejects and the query keeps the data it already had.
//
// SEAM: counted from GET /api/cowork for now. A dedicated counts endpoint can
// replace the queryFn; the shape (`SidebarCoworkCounts`) is what the sidebar reads.

import { useQuery } from '@tanstack/react-query';
import { API_BASE, authFetch } from '../../utils/helpers';

const shellSidebarKeys = {
    coworkCount: ['shell', 'sidebar', 'coworkCount'] as const,
};

/** What the sidebar shows of Cowork. */
export interface SidebarCoworkCounts {
    /** Assignments that are switched on. */
    active: number;
    /** Assignments with a run on the go right now. */
    running: number;
    /** Assignments whose last run waits for a decision of this person. */
    waiting: number;
}

interface ScheduleRow { isActive?: boolean; lastStatus?: string | null; currentRunStartedAt?: string | null }

const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);

/** The counts of a /api/cowork answer. */
export function coworkCounts(schedules: readonly ScheduleRow[]): SidebarCoworkCounts {
    let active = 0;
    let running = 0;
    let waiting = 0;
    for (const s of schedules) {
        if (s.isActive) active += 1;
        if (s.lastStatus === 'running' || s.currentRunStartedAt) running += 1;
        else if (WAITING_RUN.has(s.lastStatus ?? '')) waiting += 1;
    }
    return { active, running, waiting };
}

export function useActiveCoworkCountQuery() {
    return useQuery<SidebarCoworkCounts, Error>({
        queryKey: shellSidebarKeys.coworkCount,
        queryFn: async () => {
            const res = await authFetch(`${API_BASE}/api/cowork`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            const schedules: ScheduleRow[] = Array.isArray(data?.schedules) ? data.schedules : [];
            return coworkCounts(schedules);
        },
        staleTime: 0,
        retry: false,
    });
}
