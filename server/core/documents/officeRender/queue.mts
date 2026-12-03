/**
 * The conversions of one server replica: at most `concurrency` running, at most `queueMax` waiting, at most
 * `perUserMax` per owner (queued and running together; 0 = no cap), and one job per key (single-flight: a second
 * request for the same file joins the job that is already there instead of converting it again).
 *
 * Two kinds of work wait here:
 *   - `interactive`: somebody is looking at the preview right now (the panel, or the AI's view_file_pages);
 *   - `background`: a conversion made ahead of need (after an edit, so the panel finds it ready).
 * A free slot goes to interactive work first. Among interactive jobs the owners take turns (round-robin, oldest
 * first per owner), so one person's three files do not sit in front of everybody else's first file. Background
 * work runs oldest first once nobody waits. A background job that somebody then asks for interactively is
 * promoted (and runs with the interactive priority). With the queue full, an interactive job takes the place of
 * the newest background job; an owner at their share may still ask interactively when one of their own background
 * jobs can make room. A dropped background job just ends: whoever asks for that file later starts it again.
 *
 * `concurrency` may be a function, read whenever a slot is considered (the converter's own number of slots,
 * learnt from its /health).
 *
 * A job runs in the background; nobody awaits it on a request. Callers ask `status(key)` and read the result
 * from the cache when it is done, or await `settled(key)`. A job that throws is finished all the same (its error
 * is the job's own business: it records failures itself).
 */

export type QueueState = { state: 'queued'; position: number } | { state: 'rendering'; position: 0 };
export type RenderPriority = 'interactive' | 'background';

export class RenderQueueFullError extends Error {
    readonly reason: 'queue_full' | 'owner_cap';
    constructor(reason: 'queue_full' | 'owner_cap') { super(`the preview queue refused the job (${reason})`); this.name = 'RenderQueueFullError'; this.reason = reason; }
}

export interface RenderJob {
    key: string;
    owner: string;
    /** Interactive when absent. */
    priority?: RenderPriority;
    /** Called once a slot is free, with the priority the job has by then (a promotion counts). */
    run: (ctx: { priority: RenderPriority }) => Promise<void> | void;
}

export interface RenderQueueLimits {
    concurrency: number | (() => number);
    queueMax: number;
    perUserMax: number;
}

export interface RenderQueue {
    status(key: string): QueueState | null;
    /** Start or queue the job; a job with the same key already there is joined (and promoted). Throws RenderQueueFullError. */
    submit(job: RenderJob): QueueState;
    /** Resolves when the job of `key` has finished or was dropped, or at once when there is none. */
    settled(key: string): Promise<void>;
    readonly running: number;
    readonly queued: number;
}

interface Entry {
    job: RenderJob;
    priority: RenderPriority;
    done: Promise<void>;
    finish: () => void;
}

function entryOf(job: RenderJob): Entry {
    let finish: () => void = () => {};
    const done = new Promise<void>((resolve) => { finish = resolve; });
    return { job, priority: job.priority ?? 'interactive', done, finish };
}

/** The waiting jobs: interactive ones per owner (the map's order is the order owners take turns in), background ones oldest first. */
function createWaitingLine() {
    const lanes = new Map<string, Entry[]>();
    const background: Entry[] = [];

    /** Every waiting job in the order the slots will take them. */
    function order(): Entry[] {
        const out: Entry[] = [];
        const queues = [...lanes.values()];
        const total = queues.reduce((n, q) => n + q.length, 0);
        for (let round = 0; out.length < total; round++) {
            for (const q of queues) if (round < q.length) out.push(q[round] as Entry);
        }
        return out.concat(background);
    }

    function addInteractive(entry: Entry): void {
        entry.priority = 'interactive';
        const lane = lanes.get(entry.job.owner);
        if (lane) lane.push(entry); else lanes.set(entry.job.owner, [entry]);
    }

    return {
        count: (): number => background.length + [...lanes.values()].reduce((n, lane) => n + lane.length, 0),
        order,
        find: (key: string): Entry | undefined => order().find((e) => e.job.key === key),
        add(entry: Entry): void { if (entry.priority === 'interactive') addInteractive(entry); else background.push(entry); },
        /** A waiting background job somebody now waits for moves to its owner's interactive turn. */
        promote(entry: Entry): void { background.splice(background.indexOf(entry), 1); addInteractive(entry); },
        /** The next job: the first owner in turn gives one job and moves to the back; background once nobody waits. */
        takeNext(): Entry | undefined {
            const first = lanes.entries().next();
            if (first.done) return background.shift();
            const [owner, lane] = first.value;
            const entry = lane.shift();
            lanes.delete(owner);
            if (lane.length) lanes.set(owner, lane);
            return entry;
        },
        /** The newest background job (of `owner` when given). */
        newestBackground: (owner?: string): Entry | undefined => background.findLast((e) => owner === undefined || e.job.owner === owner),
        /** Drop a background job; whoever awaits it is told it is over. */
        drop(entry: Entry): void { background.splice(background.indexOf(entry), 1); entry.finish(); },
    };
}

export function createRenderQueue({ concurrency, queueMax, perUserMax }: RenderQueueLimits): RenderQueue {
    const slots = typeof concurrency === 'function' ? concurrency : () => concurrency;
    const running = new Map<string, Entry>();
    const line = createWaitingLine();

    function start(entry: Entry): void {
        running.set(entry.job.key, entry);
        void (async () => {
            try { await entry.job.run({ priority: entry.priority }); } catch { /* the job records its own failure */ } finally {
                running.delete(entry.job.key);
                entry.finish();
                fill();
            }
        })();
    }

    function fill(): void {
        while (running.size < slots()) {
            const next = line.takeNext();
            if (!next) return;
            start(next);
        }
    }

    const ownerLoad = (owner: string): number =>
        [...running.values()].filter((r) => r.job.owner === owner).length + line.order().filter((w) => w.job.owner === owner).length;

    function status(key: string): QueueState | null {
        if (running.has(key)) return { state: 'rendering', position: 0 };
        const i = line.order().findIndex((w) => w.job.key === key);
        return i >= 0 ? { state: 'queued', position: i + 1 } : null;
    }

    /** Room for one more job of this owner, making it from background work for an interactive job. */
    function makeRoom(entry: Entry): void {
        const interactive = entry.priority === 'interactive';
        if (perUserMax > 0 && ownerLoad(entry.job.owner) >= perUserMax) {
            const own = interactive ? line.newestBackground(entry.job.owner) : undefined;
            if (!own) throw new RenderQueueFullError('owner_cap');
            line.drop(own);
        }
        if (running.size < slots() || line.count() < queueMax) return;
        const newest = interactive ? line.newestBackground() : undefined;
        if (!newest) throw new RenderQueueFullError('queue_full');
        line.drop(newest);
    }

    function submit(job: RenderJob): QueueState {
        const known = line.find(job.key);
        if (known && known.priority === 'background' && (job.priority ?? 'interactive') === 'interactive') line.promote(known);
        const state = status(job.key);
        if (state) return state;
        const entry = entryOf(job);
        makeRoom(entry);
        line.add(entry);
        fill();
        return status(job.key) ?? { state: 'rendering', position: 0 };
    }

    return {
        status,
        submit,
        settled: (key) => running.get(key)?.done ?? line.find(key)?.done ?? Promise.resolve(),
        get running() { return running.size; },
        get queued() { return line.count(); },
    };
}
