// @ts-check
/**
 * At most `concurrency` conversions at once and at most `queueMax` waiting; one more is refused at once
 * (BusyError, the wrapper answers 429) instead of piling up memory and waiting callers.
 */

export class BusyError extends Error {
    constructor() { super('the converter is busy'); this.name = 'BusyError'; }
}

/** @param {{ concurrency: number, queueMax: number }} limits */
export function createLimiter({ concurrency, queueMax }) {
    let active = 0;
    /** @type {Array<() => void>} */
    const waiting = [];

    const release = () => {
        const next = waiting.shift();
        if (next) next(); else active -= 1;
    };

    return {
        get active() { return active; },
        get queued() { return waiting.length; },
        /**
         * Run `task` in a slot. Throws BusyError (before calling it) when every slot and every queue place is taken.
         * @template T
         * @param {() => Promise<T>} task
         * @returns {Promise<T>}
         */
        async run(task) {
            if (active < concurrency) active += 1;
            else if (waiting.length < queueMax) await new Promise((resolve) => { waiting.push(() => resolve(undefined)); });
            else throw new BusyError();
            try { return await task(); } finally { release(); }
        },
    };
}
