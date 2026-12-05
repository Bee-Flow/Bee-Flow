/** The voice profile availability. Screens call this, never useQuery directly. */

import { useQuery } from '@tanstack/react-query';

import { getAvailability } from '../api/endpoints';
import { voiceprintKeys } from '../api/keys';

/** `retry: false`: a refusal leaves the group hidden, which is the safe answer. */
export function useVoiceprint() {
    return useQuery({
        queryKey: voiceprintKeys.availability,
        queryFn: ({ signal }) => getAvailability(signal),
        retry: false,
    });
}
