import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { useMayDo } from '../collab/buildRights';
import { fetchCodeOverview } from './appCodeApi';

/** A pending response is distinct from a feature that is switched off. */
export function useCodeAvailability(appId: string, active = true): 'ready' | 'pending' | 'off' {
    const allowed = useMayDo('code_write');
    const { client, attached } = useOptionalQueryClient();
    const enabled = active && attached && allowed && !!appId;
    const overview = useQuery({
        queryKey: ['app-code', appId],
        queryFn: () => fetchCodeOverview(appId),
        enabled,
        staleTime: 5 * 60_000,
        retry: false,
    }, client);
    if (!enabled) return 'off';
    if (overview.isPending) return 'pending';
    return overview.isSuccess && !overview.data.off ? 'ready' : 'off';
}

/** Offer AI code creation only with the app owner's rights and a positive server answer. */
export function useCodeAvailable(appId: string, active = true): boolean {
    return useCodeAvailability(appId, active) === 'ready';
}
