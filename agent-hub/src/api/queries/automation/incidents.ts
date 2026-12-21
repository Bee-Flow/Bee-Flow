import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/typedRequest';
import { failure } from './http';

interface IncidentOptions {
    targetId: string | null;
    unavailable: boolean;
    handlers: Array<{ id: string; title: string }>;
}

async function options(response: Response): Promise<IncidentOptions> {
    if (!response.ok) throw await failure(response, 'Could not load incident settings.');
    return response.json();
}

export function useIncidentHandler(id: string) {
    const client = useQueryClient();
    const queryKey = ['automation-incident-handler', id] as const;
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => options(await apiFetch('GET /api/automation/{id}/incident-handler', { params: { id }, init: { signal } })),
        retry: false,
    });
    const mutation = useMutation({
        mutationFn: async (targetId: string | null) => options(await apiFetch('PUT /api/automation/{id}/incident-handler', {
            params: { id }, body: { targetId },
        })),
        onMutate: () => client.cancelQueries({ queryKey }),
        onSuccess: data => { client.setQueryData(queryKey, data); },
        onError: () => client.invalidateQueries({ queryKey }),
    });
    return { query, mutation };
}
