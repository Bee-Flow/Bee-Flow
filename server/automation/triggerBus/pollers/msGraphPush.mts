/**
 * A live notification subscription can stand in for reads on the Cowork
 * path. Automations still reconcile against their durable mail receipts.
 */

export interface PushState {
    externalRef?: string | null;
    expiresAt?: string | null;
}

export function hasLivePush(sub: PushState, nowMs: number): boolean {
    if (!sub.externalRef || !sub.expiresAt) return false;
    const until = Date.parse(sub.expiresAt);
    return Number.isFinite(until) && until > nowMs;
}
