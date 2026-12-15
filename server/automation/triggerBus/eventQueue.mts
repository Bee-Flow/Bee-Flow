/**
 * Durable event delivery lives in PostgreSQL. The only in-process state is
 * capacity and an in-flight claim. Repeated wakeups share one claim query.
 */
import type { claimEventDeliveries, finishEventDelivery } from '../../stores/automationStore/eventDeliveries.js';

type Work = Awaited<ReturnType<typeof claimEventDeliveries>>[number];
type Failure = 'expired' | 'denied' | 'deferred';
type Options = {
    capacity: number;
    enabled: () => Promise<boolean>;
    claim: typeof claimEventDeliveries;
    finish: typeof finishEventDelivery;
    start: (work: Work) => Promise<'started' | 'retired'>;
    problem: (source: Work['source'], failure: Failure) => Promise<void>;
    warn: (phase: 'claim' | 'delivery' | 'release') => void;
};

type Input = Record<string, unknown>;
interface Entry {
    triggerKind: 'app_event';
    rootStepId: string | null;
    triggerPayload: Input;
    eventLease: Work['lease'];
}

/** Decode only after checking that this subscription still belongs to the
 * live automation. The runner rechecks the owner and current source access.
 */
export async function startDelivery<A extends { isActive?: boolean; isDraft?: boolean }>(work: Work, deps: {
    load: (source: Work['source']) => Promise<A | null>;
    open: (work: Work) => Input;
    run: (automation: A, entry: Entry) => Promise<unknown>;
}): Promise<'started' | 'retired'> {
    const automation = await deps.load(work.source);
    if (!automation?.isActive || automation.isDraft) return 'retired';
    const { provider, eventType, triggerStepId } = work.source;
    await deps.run(automation, {
        triggerKind: 'app_event', rootStepId: triggerStepId ?? null,
        triggerPayload: { ...deps.open(work), provider, event: eventType },
        eventLease: work.lease,
    });
    return 'started';
}

function refused(error: unknown): boolean {
    if (!error || typeof error !== 'object' || !('code' in error)) return false;
    return error.code === 'automation_owner_inactive' || error.code === 'automation_event_unavailable';
}

/** The run insert itself consumes the lease. A failed start before that
 * transaction remains retriable, including a temporary owner lookup failure.
 * After that transaction no exception can cause a second admission. */
async function deliver(o: Options, work: Work) {
    const { lease, source } = work;
    if (work.expired) {
        if (await o.finish(lease, 'discard')) await o.problem(source, 'expired');
        return;
    }
    try {
        const result = await o.start(work);
        if (result === 'retired') await o.finish(lease, 'discard');
    } catch (error) {
        const denied = refused(error);
        if (await o.finish(lease, denied ? 'discard' : 'retry')) {
            await o.problem(source, denied ? 'denied' : 'deferred');
        }
    }
}

export function createEventQueue(o: Options) {
    let stopped = false;
    let filling: Promise<void> | null = null;
    let again = false;
    const active = new Set<Work>();

    async function release(work: Work) {
        try { await o.finish(work.lease, 'release'); }
        catch { o.warn('release'); } // Expiry also makes the work claimable.
    }

    function launch(work: Work) {
        active.add(work);
        void deliver(o, work).catch(() => o.warn('delivery')).finally(() => {
            active.delete(work);
            void wake();
        });
    }

    async function fill() {
        do {
            again = false;
            const free = o.capacity - active.size;
            if (free < 1 || stopped) return;
            if (!await o.enabled() || stopped) return;
            const rows = await o.claim(free);
            if (stopped) {
                await Promise.all(rows.map(release));
                return;
            }
            for (const work of rows) launch(work);
        } while (again);
    }

    function wake(): Promise<void> {
        if (stopped) return Promise.resolve();
        if (filling) {
            again = true;
            return filling;
        }
        filling = fill().catch(() => o.warn('claim')).finally(() => {
            filling = null;
            // A new commit can race the last empty result or the finalizer.
            if (again && active.size < o.capacity) void wake();
        });
        return filling;
    }

    async function stop() {
        stopped = true;
        await filling;
        // The guarded insert and release race on the same row. A release
        // cannot revive a run that has already crossed that boundary.
        await Promise.all(Array.from(active, release));
    }

    return { wake, stop, active: () => active.size };
}
