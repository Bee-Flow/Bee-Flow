// References to an in-progress sign-in live only in this tab.
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '../client';
import { useAdminOrgScope, withOrgIdParam } from '../adminOrgScope';
import { mcpLibraryKeys, type McpLibraryError, libraryRequest, sensitiveMcpRequest } from './mcpLibrary';

const noRetry = { retry: false } as const;

interface SignInStart { flowId: string; url: string }
interface SignInStatus { flowId?: string; state: 'waiting' | 'approved' | 'failed' | 'expired' }

export function useMcpSignIn(catalogId: string, memberServerId?: string, organizationUrl?: string) {
    const orgId = useAdminOrgScope();
    return useMutation<SignInStart, McpLibraryError, string>({
        ...sensitiveMcpRequest,
        mutationFn: locale => {
            const route = memberServerId
                ? `/api/mcp-library/me/${encodeURIComponent(memberServerId)}/oauth/start`
                : withOrgIdParam(`/api/mcp-library/org/oauth/${encodeURIComponent(catalogId)}/start`, orgId);
            return libraryRequest(() => apiClient.post<SignInStart>(route, { locale, url: organizationUrl }, noRetry), 'Sign-in unavailable.');
        },
    });
}

export function useMcpSignInStatus(flowId?: string) {
    return useQuery<SignInStatus, McpLibraryError>({
        ...sensitiveMcpRequest,
        queryKey: [...mcpLibraryKeys.all, 'sign-in', flowId],
        enabled: !!flowId,
        queryFn: async ({ signal }) => {
            const result = await libraryRequest(() => apiClient.get<SignInStatus>('/api/mcp-library/oauth/status', { signal, ...noRetry }), 'Sign-in unavailable.');
            return result.flowId === flowId ? result : { state: 'expired' };
        },
        refetchInterval: query => query.state.data?.state === 'waiting' && !query.state.error ? 2000 : false,
        refetchOnWindowFocus: query => query.state.data?.state === 'waiting',
    });
}

export function useCancelMcpSignIn() {
    return useMutation({
        ...sensitiveMcpRequest,
        mutationFn: (flowId: string) => apiClient.post('/api/mcp-library/oauth/cancel', { flowId }, noRetry),
    });
}
