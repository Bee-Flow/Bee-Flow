/** The Skill store's reads and writes. A failed stats read only loses the Popular and Recently used order. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { skillKeys } from '../api/keys';
import { attachSkillToAgent, copySkill, getSkillStoreStats, listOwnAgents } from '../api/storeEndpoints';

export function useSkillStoreStats() {
    return useQuery({
        queryKey: [...skillKeys.all, 'store', 'stats'] as const,
        queryFn: ({ signal }) => getSkillStoreStats(signal),
        retry: false,
        staleTime: 30_000,
    });
}

export function useOwnAgents(userId: string, enabled: boolean) {
    return useQuery({
        queryKey: ['agents', 'own', userId] as const,
        queryFn: ({ signal }) => listOwnAgents(userId, signal),
        enabled: enabled && Boolean(userId),
        staleTime: 30_000,
    });
}

export function useCopySkill() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, name }: { id: string; name?: string }) => copySkill(id, name),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: skillKeys.all }),
    });
}

export function useAttachSkill() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ agentId, skillId }: { agentId: string; skillId: string }) => attachSkillToAgent(agentId, skillId),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['agents'] }),
    });
}
