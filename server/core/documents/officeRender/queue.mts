/**
 * The conversions of one server replica: at most `concurrency` running, at most `queueMax` waiting, at most
 * `perUserMax` per owner (queued and running together; 0 = no cap), and one job per key (single-flight: a second
 * request for the same file joins the job that is already there instead of converting it again).
 *
 * A job runs in the background; nobody awaits it on a request. Callers ask `status(key)` and read the result
 * from the cache when it is done. A job that throws is finished all the same (its error is the job's own
 * business: it records failures itself).
 */

export type QueueState = { state: 'queued'; position: number } | { state: 'rendering'; position: 0 };

export class RenderQueueFullError extends Error {
    readonly reason: 'queue_full' | 'owner_cap';
    constructor(reason: 'queue_full' | 'owner_cap') { super(`the preview queue refused the job (${reason})`); this.name = 'RenderQueueFullError'; this.reason = reason; }
}

export interface RenderJob {
    key: string;
    owner: string;
    run: () => Promise<void>;
}

export interface RenderQueueLimits {
    concurrency: number;
    queueMax: number;
    perUserMax: number;
}

export interface RenderQueue {
    status(key: string): QueueState | null;
    /** Start or queue the job; a job with the same key already there is joined. Throws RenderQueueFullError. */
    submit(job: RenderJob): QueueState;
    /** Resolves when the job of `key` has finished (for tests and shutdown), or at once when there is none. */
    settled(key: string): Promise<void>;
    readonly running: number;
    readonly queued: number;
}

export function createRenderQueue({ concurrency, queueMax, perUserMax }: RenderQueueLimits): RenderQueue {
    const running = new Map<string, { job: RenderJob; done: Promise<void> }>();
    const waiting: Array<{ job: RenderJob; done: Promise<void>; start: () => void }> = [];

    const ownerLoad = (owner: string): number =>
        [...running.values()].filter((r) => r.job.owner === owner).length + waiting.filter((w) => w.job.owner === owner).length;

    /** The next waiting job takes the slot that just came free. */
    function handOff(): void {
        const next = waiting.shift();
        if (!next) return;
        running.set(next.job.key, { job: next.job, done: next.done });
        next.start();
    }

    async function execute(job: RenderJob): Promise<void> {
        try { await job.run(); } catch { /* the job records its own failure */ } finally {
            running.delete(job.key);
            handOff();
        }
    }

    function status(key: string): QueueState | null {
        if (running.has(key)) return { state: 'rendering', position: 0 };
        const i = waiting.findIndex((w) => w.job.key === key);
        return i >= 0 ? { state: 'queued', position: i + 1 } : null;
    }

    function submit(job: RenderJob): QueueState {
        const known = status(job.key);
        if (known) return known;
        if (perUserMax > 0 && ownerLoad(job.owner) >= perUserMax) throw new RenderQueueFullError('owner_cap');
        if (running.size < concurrency) {
            // In the map before it starts: a job that fails at once must still find its own entry to remove.
            const entry = { job, done: Promise.resolve() };
            running.set(job.key, entry);
            entry.done = execute(job);
            return { state: 'rendering', position: 0 };
        }
        if (waiting.length >= queueMax) throw new RenderQueueFullError('queue_full');
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        waiting.push({ job, done: gate.then(() => execute(job)), start: release });
        return { state: 'queued', position: waiting.length };
    }

    return {
        status,
        submit,
        settled: (key) => running.get(key)?.done ?? waiting.find((w) => w.job.key === key)?.done ?? Promise.resolve(),
        get running() { return running.size; },
        get queued() { return waiting.length; },
    };
}
