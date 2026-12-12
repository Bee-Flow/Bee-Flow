/**
 * What happens after a load run finished: the one place a finished load announces itself. A part
 * that reacts to rows that just arrived registers a listener here (`onLoadFinished`), so the load
 * run itself stays the same:
 *
 *   - the inbox of a push source drops the events the run applied (inbox.mts)
 *   - the freshness of the table is measured and its state kept (freshness.mts)
 *   - a `dataReady` trigger starts its action (triggers/kinds/dataReady.mts through dataReady.mts)
 *   - a refresh of the model tables that read the raw table can follow (the part that owns the
 *     refresh registers here too)
 *
 * A listener never fails the run, and never delays it for long: a listener that throws is logged
 * (by its name) and the next one runs.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** One finished load: who and what, and what it changed (counts only, never a row). */
export type LoadFinished = {
    appId: string; orgId: string | null; ownerId: string;
    sourceId: string; tableId: string; tableKey: string; jobId: string;
    rowsIn: number; changed: number; truncated: boolean;
    /** The highest cursor value the run saw, for a source with a cursor. */
    cursor: string | null;
    finishedAt: number;
};

export type LoadListener = (event: LoadFinished) => Promise<void>;

const listeners = new Map<string, LoadListener>();

/** Register a listener under a name; the same name again replaces it. */
export function onLoadFinished(name: string, listener: LoadListener): void {
    listeners.set(name, listener);
}

/** Test seam: forget a listener. */
export function _forgetLoadListener(name: string): void {
    listeners.delete(name);
}

/** Tell every listener that a load finished. */
export async function announceLoadFinished(event: LoadFinished): Promise<void> {
    for (const [name, listener] of [...listeners]) {
        try {
            await listener(event);
        } catch (e) {
            (nodeRequire('../../telemetry/log') as { warn: (m: string) => void }).warn(`[warehouse] the listener ${name} failed after a load (${(e as Error)?.name || 'error'})`);
        }
    }
}
