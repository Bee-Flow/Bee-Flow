import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefusedError } from '../mutate';
import { queryClient } from '../queryClient';
import { apiJson } from '../typedRequest';
import { READ_ONCE } from './readOnce';
import { shieldStatusKeys } from './shieldStatus';

export function refreshShieldAccess(orgId?: string) {
    void queryClient.invalidateQueries({ queryKey: shieldStatusKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['auth', 'my-entitlements'] });
    if (orgId) {
        void queryClient.invalidateQueries({ queryKey: ['org-shield-policy', orgId], refetchType: 'none' });
        void queryClient.invalidateQueries({ queryKey: ['shield-exemption-apps', orgId] });
    }
}

function isEditorPolicy(data: Record<string, unknown> | null | undefined) {
    // Members only receive the active status. An editor needs the full document.
    if (typeof data?.enabled !== 'boolean') return false;
    return typeof data.revision === 'string' || Array.isArray(data.piiDetectionCategories)
        || Array.isArray(data.collectionIds) || !!data.toolPiiPolicy;
}

async function readPolicy(orgId: string, signal: AbortSignal) {
    try {
        const data: Record<string, unknown> = await apiJson('GET /api/org-privacy-shield/{orgId}', {
            params: { orgId }, init: { signal },
        });
        if (!isEditorPolicy(data)) {
            if (!signal.aborted) refreshShieldAccess();
            return null;
        }
        return data;
    } catch (error) {
        if (!signal.aborted && error instanceof RefusedError && (error.status === 403 || error.status === 404)) {
            refreshShieldAccess();
        }
        throw error;
    }
}

/** Each form needs a fresh baseline. Never reuse a previous administrator's
 * settings or overwrite unsaved changes when the window regains focus. */
export function useOrgShieldPolicyQuery(orgId: string) {
    const formId = useId();
    return useQuery({
        ...READ_ONCE,
        queryKey: ['org-shield-policy', orgId, formId],
        queryFn: ({ signal }) => readPolicy(orgId, signal),
        enabled: !!orgId,
        staleTime: 'static',
        gcTime: 0,
    });
}
