/** In-memory store adapter for poller tests that observe accepted events. */
interface Observer {
    updateSubscription: (id: string, patch: Record<string, unknown>) => Promise<unknown>;
    resetSubscriptionFailures: (id: string) => Promise<void>;
}
type Subscription = { id: string, provider: string, eventType: string, lastCursor?: string | null };
type Event = { provider: string, event: string, payload: Record<string, unknown> };
type Listen = (sub: Subscription, ev: Event) => void;

export function observePoll(onEvent?: Listen) {
    return async function commit(this: Observer, sub: Subscription, cursor: string | null, events: Event['payload'][]) {
        if (cursor !== (sub.lastCursor ?? null)) await this.updateSubscription(sub.id, { lastCursor: cursor });
        await this.updateSubscription(sub.id, { lastPolledAt: new Date().toISOString() });
        await this.resetSubscriptionFailures(sub.id);
        for (const payload of events) onEvent?.(sub, { provider: sub.provider, event: sub.eventType, payload });
        return { queued: 0 }; // Synchronous test consumer, no pending worker.
    };
}
