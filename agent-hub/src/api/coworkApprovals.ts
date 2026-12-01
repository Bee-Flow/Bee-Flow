// The decision a Cowork plan run waits for, as the home's "send" card reads it: the pending approval of the item's
// automation (GET /api/automation/approvals, the viewer's own, narrowed to that automation) and the answer to it
// (POST /api/automation/approvals/:id/decide). Nothing here is Cowork's own route: an approval step of a plan is an
// ordinary approval of the automation the plan is made from.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from './typedRequest';
import { useTranslation } from '@/hooks/useTranslation';

/** The parts of a pending approval the card shows. */
export interface PendingApproval {
    id: string;
    /** What the step asks, in the plan's words. */
    prompt: string;
    /** What it would send, as the step wrote it; null when it wrote nothing. */
    detailsMd: string | null;
}

const asApproval = (row: unknown): PendingApproval | null => {
    if (!row || typeof row !== 'object') return null;
    const r = row as { id?: unknown; prompt?: unknown; detailsMd?: unknown };
    if (typeof r.id !== 'string' || !r.id) return null;
    return { id: r.id, prompt: typeof r.prompt === 'string' ? r.prompt : '', detailsMd: typeof r.detailsMd === 'string' && r.detailsMd ? r.detailsMd : null };
};

/**
 * The question a run waits for: the one Needs you named (`approvalId`), or (an older server) the newest pending approval
 * of the automation. Null when nothing waits; a refusal (no approvals licence) errors and is not retried.
 */
export function usePendingApproval(automationId: string | null | undefined, approvalId?: string | null) {
    return useQuery<PendingApproval | null, Error>({
        queryKey: ['cowork', 'approval', approvalId ?? automationId ?? ''],
        enabled: !!(approvalId || automationId),
        queryFn: async () => {
            if (approvalId) {
                const { approval } = await apiJson<'GET /api/automation/approvals/{id}', { approval?: { status?: string } }>('GET /api/automation/approvals/{id}', { params: { id: approvalId } });
                return approval?.status === 'pending' ? asApproval(approval) : null;
            }
            const body = await apiJson<'GET /api/automation/approvals', { approvals?: unknown[] }>('GET /api/automation/approvals', {
                query: { scope: 'mine', status: 'pending', limit: 1, automationId: String(automationId) },
            });
            return Array.isArray(body.approvals) ? asApproval(body.approvals[0]) : null;
        },
        staleTime: 15_000,
        retry: false,
    });
}

/**
 * Approve it (the run goes on and sends) or reject it (nothing is sent; a rejection always carries a reason, the owner's
 * own or a fixed one). Every Cowork read and the shell's approvals
 * count are read again, so "Waiting for you", the bell and the Cowork place clear together.
 */
export function useDecideApproval() {
    const client = useQueryClient();
    const { t } = useTranslation();
    return useMutation<unknown, Error, { id: string; decision: 'approve' | 'reject'; reason?: string; settle?: boolean }>({
        mutationFn: ({ id, decision, reason }) => apiJson('POST /api/automation/approvals/{id}/decide', { params: { id }, body: {
            decision, ...(decision === 'reject' ? { reason: reason?.trim() || t('cowork_flow.decision.not_sent', 'Not sent by the owner in Cowork.') } : {}),
        } }),
        // `settle: false`: the card has a question left; Cowork is read again once that is answered.
        onSuccess: (_answer, { settle = true }) => Promise.all([
            settle ? client.invalidateQueries({ queryKey: ['cowork'] }) : undefined,
            client.invalidateQueries({ queryKey: ['shell', 'approvals'] }),
        ]),
    });
}
