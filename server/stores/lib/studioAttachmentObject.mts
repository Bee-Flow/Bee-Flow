/** Existing uploads share their SHA-256 object. A transaction needs an object
 * that its rollback alone can delete, even during a simultaneous identical
 * upload. The ledger mints these IDs. The content digest stays unchanged. */
import { createHash, randomUUID } from 'node:crypto';

export const transactionAttachmentId = () => 'txf_' + randomUUID();

export function isTransactionAttachment(id: unknown): id is string {
    return typeof id === 'string' && /^txf_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
}

/** Keep the same owner/app prefix and 64 hex characters as legacy download links. */
export function attachmentObjectName(sha256: string, id?: string): string {
    return isTransactionAttachment(id) ? createHash('sha256').update(id + ':' + sha256).digest('hex') : sha256;
}
