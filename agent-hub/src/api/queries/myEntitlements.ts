// GET /auth/my-entitlements: what this user may use (the unified resolver
// snapshot). Each session owns a separate query. Never carry the previous
// organisation's data over while the new request is in flight.

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';

export function useMyEntitlementsQuery<T>(session: number) {
    return useQuery<T, Error>({
        queryKey: ['auth', 'my-entitlements', session],
        // An operator may have changed the organisation's access in another
        // session. Refresh on return to a stale tab, never on a chat turn.
        // The provider also mounts before sign-in, when no snapshot exists.
        staleTime: 60_000,
        retry: false,
        refetchOnWindowFocus: query => query.state.data !== undefined,
        refetchOnReconnect: query => query.state.data !== undefined,
        gcTime: 0,
        queryFn: ({ signal }) => apiJson<'GET /auth/my-entitlements', T>('GET /auth/my-entitlements', { init: { signal } }),
    });
}
