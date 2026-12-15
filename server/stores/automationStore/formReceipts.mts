import { createHash, randomUUID } from 'node:crypto';
import type { FormTransaction } from './formTransaction.mts';
import { HttpError } from '../../shared/httpErrors.js';
import { initDB, getOne, run } from './core.js';

export type FormReceipt = { requestHash: string; claimId: string };
export type SubmissionKey = {
    token: string; visitorId: string | null; sessionId?: string;
    nonce: string; csrf: string;
};
type Reservation =
    | { state: 'new'; receipt: FormReceipt }
    | { state: 'busy' }
    | { state: 'received'; sessionId: string | null };

const digest = (parts: (string | null)[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** The request key prevents duplicate work. Returning a session after a lost
 * response additionally requires the original signed page, a high-entropy
 * browser nonce and the same visitor. Short legacy nonces only deduplicate. */
export function receiptKey({ token, visitorId, sessionId, nonce, csrf }: SubmissionKey) {
    const requestHash = digest([token, visitorId, sessionId || null, nonce]);
    const proof = /^[a-f0-9]{48}$/.test(nonce) ? digest([requestHash, csrf]) : null;
    const legacy = sessionId ? `form:${token}:${sessionId}:${nonce}` : `form:${token}:${nonce}`;
    return { requestHash, proof, legacy };
}

export async function reserveFormReceipt(key: SubmissionKey): Promise<Reservation> {
    await initDB();
    const { requestHash, proof, legacy } = receiptKey(key);
    const claimId = randomUUID();
    // A failed request drops its claim immediately. Only a crashed handler
    // needs the timeout. A late handler cannot commit over a newer claim.
    const claimed = await getOne(
        `INSERT INTO automation_form_receipts AS r (request_hash, proof_hash, claim_id)
         SELECT $1, $2, $3 WHERE NOT EXISTS (
             SELECT 1 FROM automation_webhook_seen_nonces
              WHERE nonce = $4 AND seen_at > NOW() - INTERVAL '24 hours')
         ON CONFLICT (request_hash) DO UPDATE
            SET claim_id = EXCLUDED.claim_id, proof_hash = EXCLUDED.proof_hash, created_at = NOW(), session_id = NULL
          WHERE r.created_at <= NOW() - INTERVAL '24 hours'
             OR (r.claim_id IS NOT NULL AND r.created_at <= NOW() - INTERVAL '5 minutes')
         RETURNING request_hash`, [requestHash, proof, claimId, legacy]);
    if (claimed) return { state: 'new', receipt: { requestHash, claimId } };

    // Read in a new statement so it can see a concurrent winner. The form
    // route has already rechecked the caller's access to this form.
    const prior = await getOne(
        `SELECT r.claim_id, s.id FROM automation_form_receipts r
           LEFT JOIN automation_form_sessions s ON s.id = r.session_id
            AND s.form_page_id = $3 AND s.visitor_id IS NOT DISTINCT FROM $4::text
            AND r.proof_hash = $2 AND s.expires_at > NOW()
          WHERE r.request_hash = $1`, [requestHash, proof, key.token, key.visitorId]);
    if (prior) return prior.claim_id ? { state: 'busy' } : { state: 'received', sessionId: prior.id || null };
    // During a rolling upgrade honour a recent delivery recorded by the
    // previous server. A concurrent refusal, on the other hand, is retryable.
    const old = await getOne(`SELECT 1 FROM automation_webhook_seen_nonces
        WHERE nonce = $1 AND seen_at > NOW() - INTERVAL '24 hours'`, [legacy]);
    return old ? { state: 'received', sessionId: null } : { state: 'busy' };
}

export async function releaseFormReceipt(receipt: FormReceipt): Promise<void> {
    await run('DELETE FROM automation_form_receipts WHERE request_hash = $1 AND claim_id = $2',
        [receipt.requestHash, receipt.claimId]);
}

/** Confirm in the transaction which makes this work durable, before HTTP 202. */
export async function confirmFormReceipt(db: FormTransaction, receipt: FormReceipt, id: string) {
    const changed = await db.query(
        `UPDATE automation_form_receipts SET session_id = $3, claim_id = NULL, created_at = NOW()
          WHERE request_hash = $1 AND claim_id = $2 RETURNING request_hash`,
        [receipt.requestHash, receipt.claimId, id]);
    if (!changed.rows.length) throw new HttpError(409, 'form_submitting', 'This submission changed. Please try again.');
}

export async function deleteExpiredFormReceipts(limit: number) {
    await run(`DELETE FROM automation_form_receipts WHERE request_hash IN (
        SELECT request_hash FROM automation_form_receipts
         WHERE created_at <= NOW() - INTERVAL '24 hours'
         ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)`, [limit]);
}
