import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { RefusedError } from '@/api/mutate';
import { automationPeopleKeys } from './people';

const PREFLIGHT = 'GET /api/automation/_ownership/preflight';
const KINDS = ['event', 'action', 'http', 'agent', 'block'] as const;
const STATUSES = ['available', 'missing', 'previous_owner', 'unknown'] as const;
export type DependencyCheck = {
    kind: typeof KINDS[number];
    status: typeof STATUSES[number];
    step: string;
};
export type OwnershipReport = { live: boolean; callerConnections: boolean; checks: DependencyCheck[] };
interface Preflight {
    revision: string;
    reports: OwnershipReport[];
}

export type Holder = { id: string; name: string; active: boolean };
export type Dependency = { id: string; enabled: boolean } & (
    { title: string; kind: 'automation' | 'block' }
    | { kind: 'stage'; title: string | null; solutionId: string; stage: 'uat' | 'prd'; runsAs: boolean; ownsStage: boolean }
);
type Page<Row> = { rows: Row[]; more: boolean };

const liveReview = { retry: false, gcTime: 0, staleTime: 0 } as const;

export function useDependencyOwners(q: string, page: number) {
    return useQuery({
        ...liveReview,
        queryKey: ['automation-ownership', 'holders', q, page],
        queryFn: async ({ signal }): Promise<Page<Holder>> =>
            apiJson('GET /api/automation/_ownership/dependencies', { query: { q, page }, init: { signal } }),
    });
}

export function useOwnerDependencies(ownerId: string, page: number) {
    return useQuery({
        ...liveReview,
        queryKey: ['automation-ownership', 'details', ownerId, page],
        queryFn: async ({ signal }): Promise<Page<Dependency>> =>
            apiJson('GET /api/automation/_ownership/dependencies', { query: { ownerId, page }, init: { signal } }),
    });
}

function validReport(report: OwnershipReport) {
    return typeof report?.live === 'boolean' && typeof report.callerConnections === 'boolean'
        && Array.isArray(report.checks) && report.checks.every(check =>
            KINDS.includes(check?.kind) && STATUSES.includes(check.status) && typeof check.step === 'string');
}

export function useOwnerPreflight(automationId: string, userId: string, expectedSharesRevision?: string) {
    return useQuery({
        ...liveReview,
        queryKey: ['automation-ownership', 'check', automationId, userId, expectedSharesRevision],
        enabled: !!userId,
        queryFn: async ({ signal, client }) => {
            const result = await apiJson<typeof PREFLIGHT, Preflight>(PREFLIGHT, {
                query: { automationId, userId, expectedSharesRevision }, init: { signal },
            }).catch(error => {
                if (error instanceof RefusedError && [403, 404, 409].includes(error.status)) {
                    void client.invalidateQueries({ queryKey: automationPeopleKeys.shares(automationId) });
                }
                throw error;
            });
            if (!/^[a-f0-9]{64}$/.test(result?.revision) || !Array.isArray(result.reports)
                || !result.reports.length || !result.reports.every(validReport)) throw new Error('incomplete_preflight');
            return result;
        },
    });
}
