/** A task's desk and what its owner changes there; after any change every desk read is read again. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { acceptDesk, allowHandOff, getDeskView, getItemDesk, leaveDesk, setDeskRole, withdrawHandOff } from '../api/desks';
import { coworkKeys } from '../api/keys';

export function useItemDesk(id: string) {
    return useQuery({ queryKey: coworkKeys.itemDesk(id), queryFn: ({ signal }) => getItemDesk(id, signal), retry: false });
}

export function useDeskView(deskId: string | null) {
    return useQuery({
        queryKey: coworkKeys.deskView(deskId ?? ''),
        queryFn: ({ signal }) => getDeskView(deskId ?? '', signal),
        enabled: !!deskId,
        retry: false,
    });
}

function useDeskChange<V, R>(fn: (vars: V) => Promise<R>, onError?: (error: Error) => void) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.desks });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.needsYou });
        },
        onError,
    });
}

export function useDeskActions(id: string, onError?: (error: Error) => void) {
    return {
        accept: useDeskChange((deskId: string) => acceptDesk(deskId, id), onError),
        leave: useDeskChange((deskId: string) => leaveDesk(deskId, id), onError),
        chooseRole: useDeskChange(({ deskId, deskRole }: { deskId: string; deskRole: string | null }) => setDeskRole(deskId, id, deskRole), onError),
        allow: useDeskChange(({ deskId, followerId }: { deskId: string; followerId: string }) => allowHandOff(deskId, followerId), onError),
        withdraw: useDeskChange(({ deskId, followerId }: { deskId: string; followerId: string }) => withdrawHandOff(deskId, followerId), onError),
    };
}
