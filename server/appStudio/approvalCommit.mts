/** A human decision can be recorded even if the required app update was refused.
 * Only a committed update can release the rest of the action. The private
 * symbol stays server-side and can never be forged in a decision payload. */
import type { ApprovalRow } from './approvalWaits.mts';

export const APPROVAL_WRITE_REFUSED = Symbol('approval_write_refused');
type Audit = { decision: string; source?: string | null };
type Outcome = 'ready' | 'refused' | 'waiting';

export function needsUpdate(approval: ApprovalRow) {
    const hook = approval.onDecided as { set?: Record<string, unknown> } | undefined;
    const values = hook?.set?.[String(approval.status)];
    return !!values && typeof values === 'object' && Object.keys(values).length > 0;
}

/** Recovery after another process took the decision. A short gap between its
 * decision and its hook audit is normal. Past that window fail closed, even
 * after a crash or a failed audit write. A missing receipt never means success. */
export async function recoverUpdate(approval: ApprovalRow, getAudit: (id: string) => Promise<Audit[]>): Promise<Outcome> {
    if (!needsUpdate(approval)) return 'ready';
    const rows = await getAudit(approval.id);
    const outcome = rows.find(row => row.source === 'hook' && ['hook_ran', 'hook_failed'].includes(row.decision));
    if (outcome) return outcome.decision === 'hook_ran' ? 'ready' : 'refused';
    const decided = new Date(approval.decidedAt ?? '').getTime();
    return Date.now() - decided < 120_000 ? 'waiting' : 'refused';
}
