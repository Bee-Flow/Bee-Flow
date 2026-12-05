/** A task's target: read it, save its sentence and have Cowork draft the check, approve the check, take it off. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { approveCheck, draftCheck, getGoal, removeGoal, saveGoal } from '../api/goal';
import { coworkKeys } from '../api/keys';
import { DEFAULT_TARGET_PERCENT, type CoworkGoal } from '../model/target';

export function useGoal(id: string) {
    return useQuery({
        queryKey: coworkKeys.goal(id),
        queryFn: ({ signal }) => getGoal(id, signal),
        enabled: Boolean(id),
        staleTime: 60_000,
        retry: false,
    });
}

export function useGoalActions(id: string, onError: (error: Error) => void) {
    const queryClient = useQueryClient();
    const settle = (goal: CoworkGoal | null) => {
        queryClient.setQueryData(coworkKeys.goal(id), goal);
        void queryClient.invalidateQueries({ queryKey: coworkKeys.home });
    };
    const draft = useMutation({ mutationFn: () => draftCheck(id), onSuccess: settle, onError });
    const save = useMutation({
        // A new sentence takes the check off: Cowork drafts the next one right away, as on the web.
        mutationFn: ({ sentence, targetPercent }: { sentence: string; targetPercent?: number }) => saveGoal(id, sentence, targetPercent ?? DEFAULT_TARGET_PERCENT),
        onSuccess: (goal) => {
            settle(goal);
            draft.mutate();
        },
        onError,
    });
    const approve = useMutation({ mutationFn: (fingerprint: string) => approveCheck(id, fingerprint), onSuccess: settle, onError });
    const remove = useMutation({ mutationFn: () => removeGoal(id), onSuccess: () => settle(null), onError });
    return { save, draft, approve, remove, busy: save.isPending || draft.isPending || approve.isPending || remove.isPending };
}
