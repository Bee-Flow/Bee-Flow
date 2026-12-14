/**
 * How many headless screens one replica draws at once: the screenshots of the builder and the
 * screen tests (services/appStudioProbe.mts) share the same slots. STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY
 * (default 2, 0 = unlimited). A draw above the limit waits in the queue, in the order it came; it
 * never fails for it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

export const screenConcurrency = (): number => envInt('STUDIO_APP_GOLIVE_SCREEN_CONCURRENCY', 2, { min: 0 });

let active = 0;
const waiting: Array<() => void> = [];

/** Screens being drawn and screens waiting for a slot (for tests and the log). */
export const screenSlotsState = (): { active: number; waiting: number } => ({ active, waiting: waiting.length });

async function take(max: number): Promise<void> {
    if (active < max) { active += 1; return; }
    // The slot is handed over by whoever leaves: `active` stays as it is.
    await new Promise<void>((resolve) => { waiting.push(resolve); });
}

function leave(): void {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
}

/** Run `fn` when a slot is free; the slot is given back when it settles. */
export async function withScreenSlot<T>(fn: () => Promise<T>): Promise<T> {
    const max = screenConcurrency();
    if (!max) return fn();
    await take(max);
    try {
        return await fn();
    } finally {
        leave();
    }
}
