import { useMutation, useQuery } from '@tanstack/react-query';
import { type ApiBody, apiJson, apiRequest } from './typedRequest';
import type { StageKey } from './stagesApi';

const save = 'PUT /api/projects/{id}/stages/{stage}/identity';
const transfer = 'POST /api/projects/{id}/stages/{stage}/identity/transfer';
export type StagePermissions = NonNullable<ApiBody<typeof save>['policy']>;
export type IdentityOptions = ApiBody<typeof save> & {
    ownerId: string;
    selectable: boolean;
    connections: Array<{ id: string; label: string }>;
    controllers: Array<{ id: string; name: string }>;
    canTransfer: boolean;
    versions: Record<string, number>;
};
type Change = ApiBody<typeof save> | ApiBody<typeof transfer>;

export function useStageIdentity(id: string, stage: StageKey, onChanged: () => void) {
    const params = { id, stage };
    const options = useQuery({
        queryKey: ['stage-identity', id, stage],
        queryFn: ({ signal }): Promise<IdentityOptions> =>
            apiJson('GET /api/projects/{id}/stages/{stage}/identity', { params, init: { signal } }),
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    });
    const mutation = useMutation({
        mutationFn: (body: Change) => 'versions' in body
            ? apiRequest(transfer, { params, body })
            : apiRequest(save, { params, body }),
        onSuccess: onChanged,
    });
    return { options, mutation };
}
