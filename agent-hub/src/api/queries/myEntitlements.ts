// GET /auth/my-entitlements: what this user may use (the unified resolver
// snapshot). Each session owns a separate query. Never carry the previous
// organisation's data over while the new request is in flight.

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';
import { READ_ONCE } from './readOnce';

export function useMyEntitlementsQuery<T>(session: number) {
    return useQuery<T, Error>({
        queryKey: ['auth', 'my-entitlements', session],
        ...READ_ONCE,
        gcTime: 0,
        queryFn: ({ signal }) => apiJson<'GET /auth/my-entitlements', T>('GET /auth/my-entitlements', { init: { signal } }),
    });
}
