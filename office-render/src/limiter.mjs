// @ts-check
/**
 * At most `concurrency` conversions at once and at most `queueMax` waiting; one more is refused at once
 * (BusyError, the wrapper answers 429) instead of piling up memory and waiting callers.
 *
 * Two kinds of waiting work: `interactive` (somebody has the preview open and is waiting for it) and
 * `background` (a conversion made ahead of need). A free slot always goes to the oldest interactive job first,
 * then to the oldest background job. With the queue full, an interactive job takes the place of the newest
 * background job, which is refused (BusyError) as if it had arrived to a full queue; a background job arriving
 * to a full queue is refused.
 *
 * Batches: a job may name a `group` (the office module that converts it). When a slot comes free and more work
 * waits than the slots can take one by one, the job that is next takes along up to `batchMax - 1` later jobs of
 * the same group and the same priority (about its share: the waiting jobs divided over the slots), and
 * `execute` gets them together. Jobs without a group, or `batchMax` 1, always run alone.
 *
 *   createLimiter({ concurrency, queueMax, batchMax?, execute? })
 *     execute(items, done) runs the items of one slot and calls done(i, err, value) once for each; an item it
 *     never reports fails. The default runs each item, a function, on its own.
 *   limiter.run(item, { priority?, group? }) -> the value execute reports for the item
 */

export class BusyError extends Error {
    constructor() { super('the converter is busy'); this.name = 'BusyError'; }
}

/** @typedef {'interactive' | 'background'} Priority */
/** @typedef {(i: number, err: unknown, value?: unknown) => void} Done */
/** @typedef {(items: unknown[], done: Done) => Promise<void>} Execute */

/** The priority a request names (the X-Office-Priority header); anything else is interactive. @param {unknown} raw */
export function priorityOf(raw) {
    return typeof raw === 'string' && raw.trim().toLowerCase() === 'background' ? 'background' : 'interactive';
}

/** Each item is a function run on its own. @type {Execute} */
async function runEachAlone(items, done) {
    for (let i = 0; i < items.length; i++) {
        try { done(i, null, await /** @type {() => Promise<unknown>} */ (items[i])()); } catch (err) { done(i, err); }
    }
}

/**
 * @typedef {{ item: unknown, priority: Priority, group: string, resolve: (v: unknown) => void, reject: (e: unknown) => void }} Entry
 */

/** @param {{ concurrency: number, queueMax: number, batchMax?: number, execute?: Execute }} limits */
export function createLimiter({ concurrency, queueMax, batchMax = 1, execute = runEachAlone }) {
    let active = 0;
    /** @type {Record<Priority, Entry[]>} */
    const waiting = { interactive: [], background: [] };
    const queued = () => waiting.interactive.length + waiting.background.length;

    /** The next job and the peers it takes along. @returns {Entry[]} */
    function nextBatch() {
        const lane = waiting.interactive.length ? waiting.interactive : waiting.background;
        const first = lane.shift();
        if (!first) return [];
        if (batchMax <= 1 || !first.group) return [first];
        const share = Math.ceil((queued() + 1) / concurrency);
        const size = Math.min(batchMax, share);
        const batch = [first];
        for (let i = 0; i < lane.length && batch.length < size;) {
            if (lane[i].group === first.group) batch.push(...lane.splice(i, 1)); else i += 1;
        }
        return batch;
    }

    /** Run one slot's entries, then hand the slot on. @param {Entry[]} batch */
    async function runSlot(batch) {
        const reported = new Set();
        try {
            await execute(batch.map((e) => e.item), (i, err, value) => {
                const entry = batch[i];
                if (!entry || reported.has(i)) return;
                reported.add(i);
                if (err) entry.reject(err); else entry.resolve(value);
            });
        } catch (err) {
            batch.forEach((e, i) => { if (!reported.has(i)) { reported.add(i); e.reject(err); } });
        }
        batch.forEach((e, i) => { if (!reported.has(i)) e.reject(new Error('the conversion reported no result')); });
        const next = nextBatch();
        if (next.length) void runSlot(next); else active -= 1;
    }

    /** A place in the queue, or BusyError. @param {Entry} entry */
    function enqueue(entry) {
        if (queued() >= queueMax) {
            const bumped = entry.priority === 'interactive' ? waiting.background.pop() : undefined;
            if (!bumped) throw new BusyError();
            bumped.reject(new BusyError());
        }
        waiting[entry.priority].push(entry);
    }

    return {
        get active() { return active; },
        get queued() { return queued(); },
        /**
         * Run `item` in a slot, alone or with others of its group. Throws BusyError (before it runs) when every
         * slot and every queue place is taken.
         * @param {unknown} item
         * @param {{ priority?: Priority, group?: string }} [opts]
         * @returns {Promise<any>}
         */
        run(item, { priority = 'interactive', group = '' } = {}) {
            return new Promise((resolve, reject) => {
                const entry = { item, priority, group, resolve, reject };
                if (active < concurrency) {
                    active += 1;
                    void runSlot([entry]);
                    return;
                }
                enqueue(entry);
            });
        },
    };
}
