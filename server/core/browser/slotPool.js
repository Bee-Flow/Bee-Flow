// @typecheck strict
'use strict';

/**
 * A slot pool for work on the shared browser container: at most `max` units
 * run at once in this process, the rest wait in line (first come, first
 * served) for at most `maxWaitMs`, then give up with `queue_timeout`.
 *
 *   const pool = createSlotPool({ max: 4, maxWaitMs: 45000 });
 *   if (pool.busy()) tellTheUser(pool.waiting() + 1);
 *   await pool.acquire();          // throws Error('queue_timeout') after maxWaitMs
 *   try { ... } finally { pool.release(); }
 *
 * browse_web (minutes of an agent loop) and web_screenshot (seconds) each have
 * a pool of their own, so a screenshot never waits behind a long browse.
 */

/**
 * @param {{ max: number, maxWaitMs: number }} opts
 */
function createSlotPool({ max, maxWaitMs }) {
    let active = 0;
    /** @type {{ settle(): void, timer: NodeJS.Timeout }[]} */
    const queue = [];

    /** @returns {Promise<void>} */
    function acquire() {
        return new Promise((resolve, reject) => {
            if (active < max) {
                active += 1;
                resolve();
                return;
            }
            const entry = /** @type {{ settle(): void, timer: NodeJS.Timeout }} */ ({});
            entry.settle = () => {
                clearTimeout(entry.timer);
                active += 1;
                resolve();
            };
            entry.timer = setTimeout(() => {
                const idx = queue.indexOf(entry);
                if (idx !== -1) queue.splice(idx, 1);
                reject(new Error('queue_timeout'));
            }, maxWaitMs);
            queue.push(entry);
        });
    }

    function release() {
        active = Math.max(0, active - 1);
        const next = queue.shift();
        if (next) next.settle();
    }

    return {
        acquire,
        release,
        /** Whether a new caller would have to wait. */
        busy: () => active >= max,
        /** How many callers wait in line now. */
        waiting: () => queue.length,
        maxWaitMs,
    };
}

module.exports = { createSlotPool };
