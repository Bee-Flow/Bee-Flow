import type { WaitHandoff } from '../../core/automationModel/durableWait.mts';
import type { Queryable } from './pauseRowStore.mts';

type RunArgs = { automationId?: string | null; userId?: string | null; version?: number | null };

// This is inside the child INSERT's transaction. The token comparison also
// protects against a rotation between initial authentication and this lock.
export async function lockDurableWait(db: Queryable, args: RunArgs, wait: WaitHandoff) {
    const { rows } = await db.query(
        `SELECT id FROM automation_runs
          WHERE id = $1 AND automation_id = $2 AND user_id = $3 AND version IS NOT DISTINCT FROM $4
            AND status = $5 AND cancel_requested IS NOT TRUE AND awaiting_step_id = $6
            AND ((status = 'awaiting_time' AND awaiting_step_expires_at <= clock_timestamp())
              OR (status = 'awaiting_callback' AND awaiting_step_expires_at > clock_timestamp()
                  AND callback_token_hash = $7))
          FOR UPDATE`,
        [wait.id, args.automationId, args.userId, args.version, 'awaiting_' + wait.kind, wait.stepId,
            wait.kind === 'callback' ? wait.tokenHash : null]);
    return rows.length > 0;
}

export async function finishDurableWait(client: Queryable, wait: WaitHandoff, childId: string) {
    await client.query(
        `UPDATE automation_runs SET status = 'success', finished_at = NOW(), awaiting_step_id = NULL,
                awaiting_step_expires_at = NULL, outcome_json = NULL, callback_token_hash = NULL,
                wait_retry_at = NULL, summary = $2 WHERE id = $1`,
        [wait.id, 'Wait completed. Continued in run ' + childId]);
    // Keep an active visitor session following the same journey across a
    // date or service callback, including on a different worker.
    await client.query(
        `UPDATE automation_form_sessions SET run_id = $2, updated_at = NOW()
          WHERE run_id = $1 AND pending_work IS NULL AND expires_at > NOW()`, [wait.id, childId]);
}
