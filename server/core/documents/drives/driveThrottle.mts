/**
 * Waiting out a drive that asked us to slow down. When Nextcloud or Microsoft Graph answers 429/503 with a
 * Retry-After (after the client's own short retries), every further call for that person and provider is refused here
 * until the time is up, with the remaining seconds, instead of calling the drive again: a throttled call still counts
 * against the limit (core/http/retryAfter.js). Per process; a waiting time is capped so a hostile or broken answer
 * cannot park a person for long.
 */

/** The longest wait this module honours. */
export const MAX_WAIT_MS = 5 * 60_000;
/** The wait when the drive throttled without saying for how long. */
export const DEFAULT_WAIT_MS = 10_000;
const MAX_KEYS = 5000;

const until = new Map<string, number>();

function keyOf(userId: string, provider: string): string {
    return `${userId}|${provider}`;
}

/** Seconds this person must still wait for this provider, or 0. */
export function waitSeconds(userId: string, provider: string, now: number = Date.now()): number {
    const key = keyOf(userId, provider);
    const t = until.get(key);
    if (t === undefined) return 0;
    if (t <= now) { until.delete(key); return 0; }
    return Math.max(1, Math.ceil((t - now) / 1000));
}

/** Remember that the drive asked this person to wait `ms` (null = it did not say). Returns the seconds recorded. */
export function noteThrottled(userId: string, provider: string, ms: number | null | undefined, now: number = Date.now()): number {
    const wait = Math.min(MAX_WAIT_MS, Math.max(1000, typeof ms === 'number' && Number.isFinite(ms) ? ms : DEFAULT_WAIT_MS));
    if (until.size >= MAX_KEYS) {
        for (const [k, t] of until) { if (t <= now) until.delete(k); }
        if (until.size >= MAX_KEYS) until.delete(until.keys().next().value as string);
    }
    until.set(keyOf(userId, provider), now + wait);
    return Math.ceil(wait / 1000);
}

/** Test hook. */
export function _resetThrottleForTests(): void {
    until.clear();
}
