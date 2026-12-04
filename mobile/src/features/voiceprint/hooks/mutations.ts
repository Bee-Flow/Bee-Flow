import { useMutation, useQueryClient } from '@tanstack/react-query';

import { deleteVoiceprint, enrolVoiceprint, type EnrolInput } from '../api/endpoints';
import { voiceprintKeys } from '../api/keys';

function useReread() {
    const queryClient = useQueryClient();
    return () => queryClient.invalidateQueries({ queryKey: voiceprintKeys.availability });
}

export function useEnrolVoiceprint() {
    const reread = useReread();
    return useMutation({ mutationFn: (input: EnrolInput) => enrolVoiceprint(input), onSuccess: reread });
}

export function useDeleteVoiceprint() {
    const reread = useReread();
    return useMutation({ mutationFn: () => deleteVoiceprint(), onSuccess: reread });
}
