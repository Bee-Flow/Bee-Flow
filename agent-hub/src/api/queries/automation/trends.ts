import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';

export interface TrendPeriod {
    total: number;
    completed: number;
    failed: number;
    partial: number;
    waitingForPeople: number;
    waitingForEvent: number;
    timed: number;
    averageMs: number | null;
    averageElapsedMs?: number | null;
    queueP95Ms: number | null;
    failureStepId: string | null;
    failureStepCount: number;
}

export interface AutomationTrend {
    automationId: string;
    title: string;
    kind: string;
    current: TrendPeriod | null;
    previous: TrendPeriod | null;
    queued: number;
    oldestQueuedAt: string | null;
}

export interface TrendWindow {
    from: string;
    through: string;
    mode: 'live' | 'tests';
}

export interface Trends extends TrendWindow {
    asOf: string;
    previousFrom: string;
    rows: AutomationTrend[];
}

export function useRunTrends(scope: 'mine' | 'org', query: TrendWindow, enabled: boolean) {
    return useQuery({
        queryKey: ['automation-run-trends', scope, query],
        enabled,
        retry: false,
        // Never keep organisation metrics across visits or permission changes.
        gcTime: 0,
        queryFn: async ({ signal }) => {
            const route = scope === 'org' ? 'GET /api/automation/_runs/org/trends' : 'GET /api/automation/_runs/trends';
            const result: Trends = await apiJson(route, { query, init: { signal } });
            if (!Array.isArray(result?.rows) || result.mode !== query.mode || result.from !== query.from || result.through !== query.through) {
                throw new Error('Invalid run statistics');
            }
            return result;
        },
    });
}
