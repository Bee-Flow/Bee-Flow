import { createHash } from 'node:crypto';
import type { FormTransaction } from './formTransaction.mts';
import { HttpError } from '../../shared/httpErrors.js';

export type UploadScope = { visitorId: string | null; sessionId?: string | null };
export type UploadAnswer = { fileId: string; field: string };

export function questionHash(pageId: string, field: string, scope: UploadScope) {
    const owner = [pageId, scope.visitorId, scope.sessionId || null, field];
    return createHash('sha256').update(JSON.stringify(owner)).digest('hex');
}

/** The queue commits ownership in the same transaction as its session,
 * after every question has passed validation. Claim overlapping batches in
 * a fixed order. Any mismatch rolls back the whole batch and the receipt. */
export async function claimUploadIds(db: FormTransaction, pageId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const claimed = await db.query(
        `WITH available AS (
            SELECT id FROM automation_form_uploads
             WHERE form_page_id = $1 AND id = ANY($2::text[]) AND scanned
               AND claimed_at IS NULL AND expires_at > clock_timestamp()
             ORDER BY id FOR UPDATE
         )
         UPDATE automation_form_uploads SET claimed_at = NOW(), expires_at = NULL
          WHERE id IN (SELECT id FROM available) AND expires_at > clock_timestamp()
          RETURNING id`, [pageId, ids]);
    if (claimed.rows.length !== ids.length) {
        throw new HttpError(409, 'form_file_changed', 'An attachment is no longer available. Please attach it again.');
    }
}

export type UploadQuota = { windowMs: number; files: number; bytes: number };

/** Preflight does not see concurrent uploads. Recheck in the insert
 * transaction after locking only this form. No external I/O under the lock. */
export async function ensureUploadRoom(db: FormTransaction, pageId: string, size: number, quota: UploadQuota) {
    const page = await db.query('SELECT id FROM automation_form_pages WHERE id = $1 FOR NO KEY UPDATE', [pageId]);
    if (!page.rows.length) throw new HttpError(404, 'not_found', 'Not found');
    const used = await db.query<{ files: number; bytes: string | number }>(
        `SELECT COUNT(*)::int AS files, COALESCE(SUM(size_bytes), 0)::bigint AS bytes
           FROM automation_form_uploads
          WHERE form_page_id = $1 AND created_at > NOW() - ($2::bigint * INTERVAL '1 millisecond')`,
        [pageId, quota.windowMs]);
    const row = used.rows[0];
    if (row.files >= quota.files || Number(row.bytes) + size > quota.bytes) {
        throw new HttpError(429, 'form_upload_quota', 'This form has received too many files recently. Please try again later.');
    }
}
