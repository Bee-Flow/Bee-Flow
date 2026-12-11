// An organisation's own Investigate limits and model routing, below the instance's RESEARCH_* values. Server side:
// routes/orgInvestigate.mts (the rule in usecases/ai/directChat/research/researchOrgLimits.mts). Only an admin of the
// organisation reads or changes it; the server clamps every number to the instance value again.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorBody, RefusedError } from '../mutate';
import { apiRequest } from '../typedRequest';

export const INVESTIGATE_NUMBER_FIELDS = [
    'maxSteps', 'followUpSteps', 'parallel', 'workerRounds', 'callsPerRound',
    'maxMinutes', 'maxTokens', 'workerOutputTokens', 'concurrentPerUser', 'concurrentPerApp',
] as const;
export const INVESTIGATE_SWITCH_FIELDS = ['review', 'clarify'] as const;
export const INVESTIGATE_ROLE_FIELDS = ['planner', 'reviewer', 'lookup', 'analysis', 'writer', 'writerComplex', 'writerLight'] as const;

export type InvestigateNumberField = typeof INVESTIGATE_NUMBER_FIELDS[number];
export type InvestigateSwitchField = typeof INVESTIGATE_SWITCH_FIELDS[number];
export type InvestigateRoleField = typeof INVESTIGATE_ROLE_FIELDS[number];

/** One field: the organisation's value (null: the instance's), the instance value, and what a run gets. */
export interface InvestigateFieldView<T> { org: T | null; instance: T; effective: T }

export interface OrgInvestigateSettings {
    configured: boolean;
    numbers: Record<InvestigateNumberField, InvestigateFieldView<number>>;
    switches: Record<InvestigateSwitchField, InvestigateFieldView<boolean>>;
    tiers: Record<InvestigateRoleField, InvestigateFieldView<string>>;
    /** The tiers a role may use: built-in ones by key, a custom tier with its own name. */
    tierOptions: { key: string; label: string | null }[];
}

export interface OrgInvestigateInput {
    numbers?: Partial<Record<InvestigateNumberField, number | null>>;
    switches?: Partial<Record<InvestigateSwitchField, boolean | null>>;
    tiers?: Partial<Record<InvestigateRoleField, string | null>>;
}

const queryKeyOf = (orgId: string) => ['orgInvestigate', orgId] as const;

/** The server's answer, or an error: a reply without the fields is never shown as the saved settings. */
function asSettings(body: unknown, failure: string): OrgInvestigateSettings {
    const value = body as Partial<OrgInvestigateSettings> | null;
    if (!value?.numbers || !value.switches || !value.tiers) throw new Error(failure);
    return { ...value, tierOptions: Array.isArray(value.tierOptions) ? value.tierOptions : [] } as OrgInvestigateSettings;
}

/** A refusal carries the server's sentence (a tier without a model, not an admin). */
async function call(send: () => Promise<Response>, failure: string): Promise<OrgInvestigateSettings> {
    try {
        return asSettings(await (await send()).json(), failure);
    } catch (err) {
        if (!(err instanceof RefusedError)) throw err;
        throw new Error(errorBody(err)?.error || failure, { cause: err });
    }
}

export function useOrgInvestigate(orgId: string | null | undefined) {
    return useQuery<OrgInvestigateSettings, Error>({
        queryKey: queryKeyOf(orgId ?? ''),
        enabled: !!orgId,
        retry: false,
        queryFn: ({ signal }) => call(
            () => apiRequest('GET /api/org-investigate/{orgId}', { params: { orgId: String(orgId) }, init: { signal } }),
            'Could not load the Investigate limits',
        ),
    });
}

export function useSaveOrgInvestigate(orgId: string) {
    const client = useQueryClient();
    return useMutation<OrgInvestigateSettings, Error, OrgInvestigateInput>({
        mutationFn: (input) => call(
            () => apiRequest('PUT /api/org-investigate/{orgId}', { params: { orgId }, body: input }),
            'Could not save the Investigate limits',
        ),
        onSuccess: (saved) => client.setQueryData(queryKeyOf(orgId), saved),
    });
}
