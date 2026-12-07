// The organisation's switch "rich visuals in chat": may the AI draw HTML visuals (show_visual) and may MCP servers
// show their own apps in the chat. Server side: routes/orgRichVisuals.mts (storage and rule in
// core/conversation/richVisualsSetting.mts). Members read it, an admin of the organisation changes it. Off by default.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../typedRequest';

export interface OrgRichVisuals {
    enabled: boolean;
    /** Saved at least once, rather than the product default. */
    configured: boolean;
}

const queryKeyOf = (orgId: string) => ['orgRichVisuals', orgId] as const;

/** The server's answer, or an error: a reply without the switch is never shown as the saved setting. */
function asSetting(body: unknown, failure: string): OrgRichVisuals {
    const value = body as Partial<OrgRichVisuals> | null;
    if (typeof value?.enabled !== 'boolean') throw new Error(failure);
    return { enabled: value.enabled, configured: value.configured === true };
}

export function useOrgRichVisuals(orgId: string | null | undefined) {
    return useQuery<OrgRichVisuals, Error>({
        queryKey: queryKeyOf(orgId ?? ''),
        enabled: !!orgId,
        retry: false,
        queryFn: async ({ signal }) => asSetting(
            await (await apiRequest('GET /api/org-rich-visuals/{orgId}', { params: { orgId: String(orgId) }, init: { signal } })).json(),
            'Could not load the rich visuals setting',
        ),
    });
}

export function useSaveOrgRichVisuals(orgId: string) {
    const client = useQueryClient();
    return useMutation<OrgRichVisuals, Error, boolean>({
        mutationFn: async (enabled) => asSetting(
            await (await apiRequest('PUT /api/org-rich-visuals/{orgId}', { params: { orgId }, body: { enabled } })).json(),
            'Could not save the rich visuals setting',
        ),
        onSuccess: (saved) => client.setQueryData(queryKeyOf(orgId), saved),
    });
}
