// @typecheck strict
/**
 * Keep the backlog in Postgres. Claiming ahead would make a waiting row
 * look like a running automation, and the stale-row reaper could take it
 * back before a worker even started it. A long Wait consumes just one slot.
 */

'use strict';

/**
 * Share capacity between primary and additional schedules, across ticks.
 * Only one refill may be active. A full query means there may be more work
 * of that kind. Alternate sources so a burst cannot starve the other kind.
 * @template T
 * @param {{
 *   concurrency: number,
 *   isStopping: () => boolean,
 *   claim: (secondary: boolean, free: number, deferred: string[]) => Promise<T[]>,
 *   execute: (item: T, defer: (id: string) => void) => Promise<void>,
 *   report: (error: unknown) => void,
 *   budget?: number,
 * }} opts
 */
function makeSchedulePool({ concurrency, isStopping, claim, execute, report, budget = 1000 }) {
    /** @type {Set<Promise<void>>} */
    const running = new Set();
    /** @type {(() => void) | null} */
    let wake = null;
    /** @type {Promise<void> | null} */
    let filling = null;
    let claiming = false;

    /**
     * @param {T} item
     * @param {Set<string>} deferred
     */
    function start(item, deferred) {
        const job = Promise.resolve().then(() => execute(item, id => deferred.add(id))).catch(report).finally(() => {
            running.delete(job);
            wake?.();
            wake = null;
        });
        running.add(job);
    }

    async function refill() {
        const sources = [false, true];
        /** @type {Set<string>} */
        const deferred = new Set();
        let remaining = budget;
        const deadline = Date.now() + 45_000;
        while (Date.now() < deadline && sources.length && remaining > 0 && !isStopping()) {
            if (running.size >= concurrency) {
                // One waiter, even if a single job outlives thousands of
                // others. Repeated Promise.race would retain callbacks on it.
                await new Promise(resolve => {
                    const timer = setTimeout(() => { wake = null; resolve(undefined); }, Math.max(1, deadline - Date.now()));
                    timer.unref();
                    wake = () => { clearTimeout(timer); resolve(undefined); };
                });
                continue;
            }
            const free = Math.min(concurrency - running.size, remaining);
            const secondary = sources.shift() === true;
            let batch;
            try {
                claiming = true;
                batch = await claim(secondary, free, [...deferred]);
            } catch (e) {
                report(e);
                continue;
            } finally {
                claiming = false;
            }
            if (batch.length === free) sources.push(secondary);
            remaining -= batch.length;
            for (const item of batch) start(item, deferred);
        }
    }

    return {
        get active() { return running.size + Number(claiming); },
        async fill({ waitForRuns = true } = {}) {
            filling ??= refill().finally(() => { filling = null; });
            await filling;
            // A one-shot pass waits for completion. The repeating clock may
            // claim work for the remaining slots on the next tick.
            if (waitForRuns) await Promise.all(running);
        },
    };
}

module.exports = { makeSchedulePool };
