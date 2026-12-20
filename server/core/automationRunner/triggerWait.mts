/**
 * A busy workflow can receive hundreds of events. Only the first local
 * waiter polls Postgres. The row update remains the sole authority across
 * replicas. A local release wakes the head without waiting a polling cycle.
 * A cancellation or timeout affects just that run, including in the middle
 * of the queue. No payloads or connection handles live here.
 */
export type MarkerResult = boolean | 'cancelled' | 'inactive';
type Options = { waitMs: number; pollMs: number; signal?: AbortSignal };
type Waiter = { wake?: () => void };
type Line = { revision: number; waiting: Set<Waiter> };

function rest(waiter: Waiter, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        const wake = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', wake);
            delete waiter.wake;
            resolve();
        };
        const timer = setTimeout(wake, ms);
        timer.unref();
        waiter.wake = wake;
        signal?.addEventListener('abort', wake, { once: true });
    });
}

function head(line: Line): Waiter | undefined {
    return line.waiting.values().next().value;
}

export class TriggerWaitQueue {
    private readonly lines = new Map<string, Line>();

    released(id: string): void {
        const line = this.lines.get(id);
        if (!line) return;
        // Remember a release between the database read and installing a timer.
        line.revision++;
        head(line)?.wake?.();
    }

    async acquire(id: string, attempt: () => Promise<MarkerResult>, options: Options): Promise<MarkerResult> {
        const line = this.lines.get(id) ?? { revision: 0, waiting: new Set<Waiter>() };
        this.lines.set(id, line);
        const waiter: Waiter = {};
        line.waiting.add(waiter);
        try {
            return await takeTurn(line, waiter, attempt, options);
        } finally {
            const first = head(line) === waiter;
            line.waiting.delete(waiter);
            if (!line.waiting.size) this.lines.delete(id);
            else if (first) head(line)?.wake?.();
        }
    }
}

async function takeTurn(line: Line, waiter: Waiter, attempt: () => Promise<MarkerResult>, { waitMs, pollMs, signal }: Options): Promise<MarkerResult> {
    const deadline = performance.now() + waitMs;
    while (!signal?.aborted) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) return false;
        if (head(line) !== waiter) {
            await rest(waiter, remaining, signal);
            continue;
        }
        const revision = line.revision;
        const result = await attempt();
        // A successful claim must reach its owner even if cancelled in flight.
        if (result !== false) return result;
        if (signal?.aborted) break;
        if (revision === line.revision) await rest(waiter, Math.min(pollMs, deadline - performance.now()), signal);
    }
    return 'cancelled';
}

export const triggerWait = new TriggerWaitQueue();

/** Bounded production queues order themselves across replicas in Postgres.
 * Local arrival order can differ from insert order. Each waiting row must
 * therefore check its own turn and refresh its heartbeat. A completion wakes
 * one local worker early and polling catches releases on other replicas. */
export class CapacityQueue {
    private readonly lines = new Map<string, Line>();

    released(id: string): void {
        const line = this.lines.get(id);
        if (!line) return;
        line.revision++;
        head(line)?.wake?.();
    }

    async acquire(id: string, attempt: () => Promise<MarkerResult>, options: Omit<Options, 'waitMs'>): Promise<MarkerResult> {
        const line = this.lines.get(id) ?? { revision: 0, waiting: new Set<Waiter>() };
        this.lines.set(id, line);
        const waiter: Waiter = {};
        line.waiting.add(waiter);
        try {
            while (!options.signal?.aborted) {
                const revision = line.revision;
                const result = await attempt();
                if (result !== false) return result;
                if (options.signal?.aborted) break;
                if (line.revision === revision) await rest(waiter, options.pollMs, options.signal);
            }
            return 'cancelled';
        } finally {
            line.waiting.delete(waiter);
            if (!line.waiting.size) this.lines.delete(id);
        }
    }
}

export const capacityWait = new CapacityQueue();
