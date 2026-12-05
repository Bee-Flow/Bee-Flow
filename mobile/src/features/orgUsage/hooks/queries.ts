/** The usage reports' reads. Screens call these, never useQuery directly. */

import { keepPreviousData, useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query';

import {
    getAdoptionAreas,
    getAdoptionGroups,
    getAdoptionPeoplePage,
    getAdoptionStudio,
    getAdoptionSummary,
    getSpendPlan,
} from '../api/adoptionEndpoints';
import { getBreakdown, getFeedback, getTerminations, getUsageOverview } from '../api/endpoints';
import { orgUsageKeys } from '../api/keys';
import type { AdoptionPeoplePage, AdoptionPeopleView } from '../model/adoptionTypes';
import type { RangePreset } from '../model/range';
import type { BreakdownReport } from '../model/types';

/**
 * A revealed read is never retried, refetched on focus or kept: each request
 * with `reveal=true` writes an access-audit row, so only the person's own tap
 * (and the pages they ask for) may cause one.
 */
const revealPolicy = (reveal: boolean) =>
    reveal ? ({ retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: 0 } as const) : ({} as const);

export function useUsageOverview(range: RangePreset, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.overview(range),
        queryFn: ({ signal }) => getUsageOverview(range, signal),
        enabled,
    });
}

export function useBreakdown(report: BreakdownReport, range: RangePreset, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.breakdown(report, range),
        queryFn: ({ signal }) => getBreakdown(report, range, signal),
        enabled,
    });
}

/** Only while the tab is open and the licence allows it (the route 403s otherwise). */
export function useOrgFeedback(range: RangePreset, reveal: boolean, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.feedback(range, reveal),
        queryFn: ({ signal }) => getFeedback(range, reveal, signal),
        enabled,
        ...revealPolicy(reveal),
    });
}

export function useOrgTerminations(range: RangePreset, reveal: boolean, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.terminations(range, reveal),
        queryFn: ({ signal }) => getTerminations(range, reveal, signal),
        enabled,
        ...revealPolicy(reveal),
    });
}

/** The plan's currency and monthly cost cap; null when it cannot be read. */
export function useSpendPlan(orgId: string | null) {
    return useQuery({
        queryKey: orgUsageKeys.plan(orgId ?? ''),
        queryFn: ({ signal }) => getSpendPlan(orgId ?? '', signal),
        enabled: Boolean(orgId),
    });
}

const READ = { placeholderData: keepPreviousData, retry: false } as const;

/** The adoption reads sit behind `advanced_usage_monitoring`: `enabled` is that gate. */
export function useAdoptionSummary(range: RangePreset, group: string, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.adoption('summary', range, group),
        queryFn: ({ signal }) => getAdoptionSummary(range, group, signal),
        enabled,
        ...READ,
    });
}

export function useAdoptionAreas(range: RangePreset, group: string, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.adoption('areas', range, group),
        queryFn: ({ signal }) => getAdoptionAreas(range, group, signal),
        enabled,
        ...READ,
    });
}

export function useAdoptionStudio(range: RangePreset, group: string, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.adoption('studio', range, group),
        queryFn: ({ signal }) => getAdoptionStudio(range, group, signal),
        enabled,
        ...READ,
    });
}

export function useAdoptionGroups(range: RangePreset, group: string, enabled: boolean) {
    return useQuery({
        queryKey: orgUsageKeys.adoption('groups', range, group),
        queryFn: ({ signal }) => getAdoptionGroups(range, group, signal),
        enabled,
        ...READ,
    });
}

/** GET /people, paged by `nextCursor`, the pages merged into one list. */
export function useAdoptionPeople(range: RangePreset, group: string, reveal: boolean, enabled: boolean) {
    return useInfiniteQuery({
        queryKey: orgUsageKeys.people(range, group, reveal),
        initialPageParam: 0,
        getNextPageParam: (last: AdoptionPeoplePage | null) => (last && last.nextCursor !== null ? last.nextCursor : undefined),
        queryFn: ({ pageParam, signal }) => getAdoptionPeoplePage({ preset: range, group, reveal, cursor: pageParam, signal }),
        select: (data: InfiniteData<AdoptionPeoplePage | null, number>): AdoptionPeopleView | null => {
            const pages = data.pages.flatMap((page) => (page ? [page] : []));
            const first = pages[0];
            if (!first) return null;
            return {
                reveal: first.reveal,
                auditRecorded: pages.every((p) => p.auditRecorded),
                people: pages.flatMap((p) => p.people),
                total: first.total,
            };
        },
        enabled,
        retry: false,
        ...revealPolicy(reveal),
    });
}
