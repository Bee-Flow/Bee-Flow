/** Never probe a resource in Nextcloud for a grant that has gone away.
 * Deduplicate checks within this ONE inbound delivery only: permissions may
 * have changed on the very next one. Mail also names its account and box,
 * so an explicit filter can rule out unnecessary mailbox reads up front.
 */
import type { mayReadSource } from './sourceAccess.mts';

export const CHECKS_IN_FLIGHT = 8;

interface Subscriber {
    userId: string;
    organizationId?: string | null;
    coworkScheduleId?: string | null;
    filter?: Record<string, unknown> | null;
}

function mismatch(filter: unknown, value: unknown): boolean {
    return filter != null && filter !== '' && String(filter).trim() !== String(value);
}

export function recipientGate(eventType: string, check: typeof mayReadSource, unavailable: () => void) {
    const rights = new Map<string, Promise<boolean>>();
    return async (sub: Subscriber, payload: Record<string, unknown>) => {
        // Cowork has its own account and integration gates in its run path.
        if (sub.coworkScheduleId) return true;
        if (eventType === 'mail.new' && (mismatch(sub.filter?.accountId, payload.accountId)
            || mismatch(sub.filter?.mailboxId, payload.mailboxId))) return false;
        const { userId, organizationId } = sub;
        const id = JSON.stringify([userId, organizationId]);
        let result = rights.get(id);
        if (!result) {
            result = check({ userId, organizationId, provider: 'nextcloud', eventType }, null).catch(() => {
                unavailable();
                return false;
            });
            rights.set(id, result);
        }
        return result;
    };
}
