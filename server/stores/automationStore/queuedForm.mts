import type { FormTransaction } from './formTransaction.mts';
import { confirmFormReceipt, type FormReceipt } from './formReceipts.mts';
import { claimUploadIds } from './formUploadClaims.mts';
import { JOURNEY_RUN_IDS } from './journeyScope.mts';

/** A session can have many pages. Every acceptance and every recovery
 * acquires a new lease, so an old worker cannot acknowledge the next page. */
export type FormLease = { sessionId: string; claimId: string };
export type Delivery = { receipt?: FormReceipt | null; uploadIds?: string[] };
type Work = {
    claimId: string;
    automationId: string;
    ownerId: string;
    kind: 'submit' | 'resume';
    parentRunId?: string;
    stepId?: string;
};
type Start = {
    automationId: string; userId: string; version?: number | null; isTest?: boolean;
    handoff?: { kind: string; id: string; stepId?: string } | null;
};

/** Reserve the actual waiting leg, which can follow a separate approval.
 * Keep the step on the run so a cancellation or an expiry still closes it.
 * All contenders lock the run before the session. */
export async function acceptFormWork(client: FormTransaction, id: string, work: Work, leaseMs: number, delivery?: Delivery): Promise<boolean> {
    if (!work.claimId || !work.automationId || !work.ownerId) return false;
    const resume = work.kind === 'resume';
    if (resume) {
        const page = await client.query(
            `SELECT id FROM automation_runs
              WHERE id = $1 AND automation_id = $2 AND user_id = $3 AND status = 'awaiting_form'
                AND awaiting_step_id = $4 AND cancel_requested IS NOT TRUE
                AND (awaiting_step_expires_at IS NULL OR awaiting_step_expires_at > clock_timestamp())
              FOR UPDATE`,
            [work.parentRunId, work.automationId, work.ownerId, work.stepId]);
        if (!page.rows.length) return false;
    }
    // A visitor can answer immediately after the run pauses, while the
    // previous submission's worker is still returning from executeAutomation.
    const saved = await client.query<{ form_page_id: string; is_test: boolean }>(
        `UPDATE automation_form_sessions SET run_id = COALESCE($1, run_id),
                pending_work = $2::jsonb, pending_attempts = 0, updated_at = NOW(),
                pending_lease_until = clock_timestamp() + ($3::bigint * INTERVAL '1 millisecond')
          WHERE id = $4 AND automation_id = $5 AND expires_at > clock_timestamp()
            AND (($1::text IS NULL AND run_id IS NULL AND pending_work IS NULL)
              OR ($1::text IS NOT NULL AND run_id IN (${JOURNEY_RUN_IDS})
                AND (pending_work IS NULL OR pending_work->>'kind' = 'submit')))
          RETURNING form_page_id, is_test`,
        [resume ? work.parentRunId : null, JSON.stringify(work), leaseMs, id, work.automationId]);
    if (!saved.rows.length) return false;
    const pageId = saved.rows[0].form_page_id;
    if (delivery?.uploadIds?.length) await claimUploadIds(client, pageId, delivery.uploadIds);
    if (!resume && !saved.rows[0].is_test) {
        await client.query(`UPDATE automation_form_pages SET last_seen_at = NOW(), submissions = submissions + 1
                         WHERE id = $1 AND is_test = FALSE`, [pageId]);
    }
    if (delivery?.receipt) await confirmFormReceipt(client, delivery.receipt, id);
    return true;
}

/** The same transaction inserts the run and attaches it to the form.
 * A submission can get another attempt only after a genuine marker collision.
 * A resume must still own the specific page the visitor answered. */
export async function ownsFormWork(db: FormTransaction, lease: FormLease, start: Start): Promise<boolean> {
    const parent = start.handoff;
    const result = await db.query(
        `SELECT s.id FROM automation_form_sessions s
          WHERE s.id = $1 AND s.automation_id = $2 AND s.pending_work->>'claimId' = $3
            AND s.expires_at > clock_timestamp() AND s.pending_lease_until > clock_timestamp()
            AND COALESCE(s.pending_work->>'ownerId', $4) = $4
            AND COALESCE(s.is_test, FALSE) = $5
            AND (($6::text IS NULL AND s.pending_work->>'kind' = 'submit'
                    AND COALESCE(s.pending_work->>'version', $8) = $8
                    AND (s.run_id IS NULL OR EXISTS (
                        SELECT 1 FROM automation_runs prior
                         WHERE prior.id = s.run_id AND prior.automation_id = s.automation_id AND prior.user_id = $4
                           AND prior.status = 'cancelled' AND prior.error = 'Skipped: automation already running')))
                OR (s.run_id = $6 AND s.pending_work->>'kind' = 'resume'
                    AND s.pending_work->>'parentRunId' = $6 AND s.pending_work->>'stepId' = $7))
          FOR UPDATE OF s`,
        [lease.sessionId, start.automationId, lease.claimId, start.userId, !!start.isTest,
            parent?.id || null, parent?.stepId || null, String(start.version)]);
    return result.rows.length === 1;
}

/** Called only with the checked session locked. Keep the first submission
 * available for marker collision retries. A continuation needs no new marker. */
export async function attachQueuedRun(db: FormTransaction, lease: FormLease, id: string, resume: boolean): Promise<void> {
    const changed = await db.query(
        `UPDATE automation_form_sessions SET run_id = $3, updated_at = NOW(),
                pending_work = CASE WHEN $4 THEN NULL ELSE pending_work END,
                pending_lease_until = CASE WHEN $4 THEN NULL ELSE pending_lease_until END,
                pending_attempts = CASE WHEN $4 THEN 0 ELSE pending_attempts END
          WHERE id = $1 AND pending_work->>'claimId' = $2
          RETURNING id`, [lease.sessionId, lease.claimId, id, resume]);
    if (!changed.rows.length) throw new Error('The form session changed before its run could be attached.');
}
