import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { mcpAccessKeys } from './mcpAccess';
import { type ApiBody, apiJson } from '../typedRequest';

export interface ServerSetting {
    name: string;
    group: string;
    kind: 'integer' | 'decimal' | 'switch' | 'choice';
    options?: string[];
    min: number;
    max: number;
    defaultValue: number;
    restart: boolean;
    zero?: string;
    environment: number | null;
    environmentName: string;
    invalidEnvironment: boolean;
    /** Saved dashboard value and the override in use on this replica. */
    override: number | null;
    active: number | null;
    pending: boolean;
}

export interface ServerSettings {
    revision: number;
    refreshSeconds: number;
    settings: ServerSetting[];
    reference: Record<string, string[]>;
}

const key = ['admin', 'server-settings'] as const;
const get = 'GET /api/admin/server-settings';
const patch = 'PATCH /api/admin/server-settings';

export function useServerSettings() {
    return useQuery({
        queryKey: key,
        queryFn: ({ signal }) => apiJson<typeof get, ServerSettings>(get, { init: { signal } }),
        gcTime: 0,
        retry: false,
        // The editor keeps the revision the admin saw until they explicitly reload.
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    });
}

export function useSaveServerSettings() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (body: ApiBody<typeof patch>) => apiJson<typeof patch, ServerSettings>(patch, { body }),
        onMutate: () => client.cancelQueries({ queryKey: key }),
        onSuccess: (data, body) => {
            client.setQueryData(key, data);
            if (body.changes.some(change => change.name.endsWith('_MCP_ENABLED'))) {
                void client.invalidateQueries({ queryKey: mcpAccessKeys.tokens() });
            }
        },
        retry: false,
    });
}
