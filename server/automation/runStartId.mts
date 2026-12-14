import { createHash } from 'node:crypto';

/**
 * One user's start gesture on one automation. A fresh random UUID comes
 * from the client. Scope it here, before it can name a database row. A
 * second tab, another starter and a scheduled run have independent ids.
 *
 * UUIDv8 (RFC 9562), SHA-256 with length-delimited inputs. The existing
 * primary key arbitrates concurrent submissions, including across workers.
 * Recovery stays a point lookup after a restart without a history scan or
 * a second index. A key is only recoverable while its row is retained.
 */
export function runStartId(automationId: string, starterId: string, requestId: string): string {
    const hash = createHash('sha256')
        .update(JSON.stringify(['automation-start/v1', automationId, starterId, requestId.toLowerCase()]))
        .digest();
    hash[6] = (hash[6] & 0x0f) | 0x80;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    const hex = hash.toString('hex', 0, 16);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
