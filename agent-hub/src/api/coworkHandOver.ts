// Handing a cowork to a colleague, over /api/cowork/:id/hand-over (server/usecases/coworkHandOver.mts).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from './typedRequest';

interface Colleague { id: string; name: string }

interface HandOverInfo { colleagues: Colleague[]; dropsStart: boolean }

const infoQuery = (coworkId: string, enabled: boolean) => ({
    queryKey: ['cowork', 'colleagues', coworkId],
    enabled,
    queryFn: async (): Promise<HandOverInfo> => {
        const body = await apiJson<'GET /api/cowork/{id}/hand-over/colleagues', Partial<HandOverInfo>>('GET /api/cowork/{id}/hand-over/colleagues', { params: { id: coworkId } });
        return { colleagues: body.colleagues ?? [], dropsStart: body.dropsStart === true };
    },
    retry: false,
});

/** Who the item can go to; read only when the section is opened. */
export function useCoworkColleagues(coworkId: string, enabled: boolean) {
    return useQuery<HandOverInfo, Error, Colleague[]>({ ...infoQuery(coworkId, enabled), select: (info) => info.colleagues });
}

/** It starts on an event, and that start does not go along: the confirmation says so, and the new owner chooses one. */
export function useHandOverDropsStart(coworkId: string, enabled: boolean): boolean {
    return useQuery<HandOverInfo, Error, boolean>({ ...infoQuery(coworkId, enabled), select: (info) => info.dropsStart }).data === true;
}

/** Hand it over; the list is read again, and this item is gone from it. */
export function useCoworkHandOver(coworkId: string) {
    const client = useQueryClient();
    return useMutation<{ itemId: string }, Error, string>({
        mutationFn: (toUserId) => apiJson<'POST /api/cowork/{id}/hand-over', { itemId: string }>('POST /api/cowork/{id}/hand-over', { params: { id: coworkId }, body: { toUserId } }),
        onSuccess: () => client.invalidateQueries({ queryKey: ['cowork'] }),
    });
}
