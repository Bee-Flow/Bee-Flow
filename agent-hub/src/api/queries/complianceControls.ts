import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, type ApiBody } from '../typedRequest';
import { READ_ONCE } from './readOnce';

export interface ComplianceFrameworkControl {
    id: string;
    regulation: string;
    active: boolean;
    enabled: boolean;
    savedEnabled?: boolean;
    draftEnabled?: boolean;
    locked: 'ceiling' | 'not_granted' | null;
}

export interface ComplianceControls {
    organizationId: string;
    enabled: boolean;
    canManage: boolean;
    canPublishSecurityTxt?: boolean;
    revision: string;
    scopeChangedAt: string | null;
    frameworks: ComplianceFrameworkControl[];
}

export type ComplianceControlsPatch = ApiBody<'PUT /api/compliance/controls'>;

export function useComplianceControls(orgId: string | null) {
    const client = useQueryClient();
    const queryKey = ['compliance', 'controls', orgId] as const;
    const query = useQuery({
        queryKey,
        ...READ_ONCE,
        enabled: !!orgId,
        queryFn: ({ signal }) => apiJson<'GET /api/compliance/controls', ComplianceControls>('GET /api/compliance/controls', { init: { signal } }),
    });
    const mutation = useMutation({
        mutationFn: (body: ComplianceControlsPatch) =>
            apiJson<'PUT /api/compliance/controls', ComplianceControls>('PUT /api/compliance/controls', { body }),
        onSuccess: async (data) => {
            client.setQueryData(queryKey, data);
            await client.invalidateQueries({
                predicate: query => query.queryKey[0] === 'compliance' && query.queryKey[1] !== 'controls',
            });
        },
    });
    const controls = query.data?.organizationId === orgId ? query.data : null;
    return {
        controls,
        loading: query.isPending,
        failed: query.isError || (!!query.data && !controls),
        save: mutation.mutateAsync,
        reload: query.refetch,
    };
}
