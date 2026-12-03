/**
 * Does a msgraph subscription row have a Graph change-notification
 * subscription that still delivers? Then the push owns its events and a
 * poller that reaches the same row (webhook rows are due for the
 * crash-recovery poll, since the Graph route does not stamp lastPushAt) must
 * not fire them a second time. A row whose subscription was never created, or
 * has expired, is the poller's.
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
