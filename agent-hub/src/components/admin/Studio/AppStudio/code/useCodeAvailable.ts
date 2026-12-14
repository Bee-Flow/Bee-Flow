import { useQuery } from '@tanstack/react-query';
import { useMayDo } from '../collab/buildRights';
import { fetchCodeOverview } from './appCodeApi';

/** Offer AI code creation only with the app owner's rights and a positive server answer. */
export function useCodeAvailable(appId: string, active = true): boolean {
    const allowed = useMayDo('code_write');
    const enabled = active && allowed && !!appId;
    const overview = useQuery({
        queryKey: ['app-code', appId],
        queryFn: () => fetchCodeOverview(appId),
        enabled,
        staleTime: 5 * 60_000,
        retry: false,
    });
    return enabled && overview.isSuccess && !overview.data.off;
}
