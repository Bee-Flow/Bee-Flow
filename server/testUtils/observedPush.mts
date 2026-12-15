/** Durable storage itself is covered by the real Postgres suite. Dispatch
 * tests follow an accepted job across the worker's real entry boundary. */
import { startDelivery } from '../automation/triggerBus/eventQueue.mts';

type Job = Parameters<typeof startDelivery>[0];
type Entry = Parameters<Parameters<typeof startDelivery>[1]['run']>[1];
type Input = Record<string, unknown>;
type Observe = (automation: {id: string}, entry: Entry) => void;

export function observePush(observe: Observe, receipt?: (source: Job['source'], data: Input) => boolean) {
    let id = 0;
    return async (source: Job['source'], _cursor: string | null, events: Input[]) => {
        let queued = 0;
        for (const data of events) {
            if (receipt && !receipt(source, data)) continue;
            const lease = { claimId: 'test', id: String(++id), subscriptionId: source.id, organizationId: null };
            await startDelivery({ source, lease, expired: false, attempts: 1, sealed: '' }, {
                load: async () => ({ id: source.automationId, isActive: true, isDraft: false }),
                open: () => data,
                run: async (automation, entry) => observe(automation, entry),
            });
            queued++;
        }
        return { queued };
    };
}
