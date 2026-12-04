/** Cowork's proposals for a task's steps: read them, approve, put aside, undo. Each refreshes the steps and what waits. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { coworkKeys } from '../api/keys';
import { approveProposal, dismissProposal, listProposals, restorePlan } from '../api/proposals';
import type { CoworkProposal } from '../model/proposals';

interface Handlers {
    onSuccess?: () => void;
    onError?: (error: Error) => void;
}

export function useProposals(id: string) {
    return useQuery({
        queryKey: coworkKeys.proposals(id),
        queryFn: ({ signal }) => listProposals(id, signal),
        enabled: Boolean(id),
        staleTime: 15_000,
        retry: false,
    });
}

function useSettle(id: string) {
    const queryClient = useQueryClient();
    return (list?: CoworkProposal[]) => {
        if (list) queryClient.setQueryData(coworkKeys.proposals(id), list);
        else void queryClient.invalidateQueries({ queryKey: coworkKeys.proposals(id) });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.plan(id) });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
        void queryClient.invalidateQueries({ queryKey: coworkKeys.needsYou });
    };
}

export function useProposalActions(id: string, handlers: Handlers = {}) {
    const settle = useSettle(id);
    const done = (list?: CoworkProposal[]) => {
        settle(list);
        handlers.onSuccess?.();
    };
    const approve = useMutation({
        mutationFn: (p: Pick<CoworkProposal, 'id' | 'fingerprint'>) => approveProposal(id, p.id, p.fingerprint),
        onSuccess: done,
        onError: (error: Error) => {
            settle();
            handlers.onError?.(error);
        },
    });
    const dismiss = useMutation({
        mutationFn: (proposalId: string) => dismissProposal(id, proposalId),
        onSuccess: done,
        onError: (error: Error) => {
            settle();
            handlers.onError?.(error);
        },
    });
    const restore = useMutation({
        mutationFn: (version: number) => restorePlan(id, version),
        onSuccess: () => done(),
        onError: handlers.onError,
    });
    return { approve, dismiss, restore };
}
