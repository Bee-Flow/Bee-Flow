/**
 * A connector sync's watermark: how the stored high-water mark is rendered for
 * an action's since-param, and how it advances over the rows a run wrote.
 * connectorSync.js uses and re-exports both.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const connectorSchema = nodeRequire('./connectorSchema') as {
    toIsoStamp: (value: unknown) => string | null;
    readPath: (row: unknown, path: string) => unknown;
};

/** Render the stored watermark into the shape the action's since-param wants. */
export function renderWatermark(iso: string | null | undefined, format?: string | null): string | number | null {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return null;
    if (format === 'unix') return Math.floor(t / 1000);
    if (format === 'date') return new Date(t).toISOString().slice(0, 10);
    return new Date(t).toISOString();
}

/** The watermark stamp of one row, as a comparable ISO string, or null. */
export function stampOf(row: unknown, field: string): string | null {
    return connectorSchema.toIsoStamp(connectorSchema.readPath(row, field));
}

export interface StampedRow<T> { row: T; i: number; stamp: string | null }

/** Oldest stamp first, rows without a stamp before all of them, the source order within a stamp. */
export function oldestFirst<T>(rows: T[], field: string): StampedRow<T>[] {
    const stamped = rows.map((row, i) => ({ row, i, stamp: stampOf(row, field) }));
    stamped.sort((a, b) => {
        if (a.stamp === b.stamp) return a.i - b.i;
        if (a.stamp === null) return -1;
        if (b.stamp === null) return 1;
        return a.stamp < b.stamp ? -1 : 1;
    });
    return stamped;
}

/** How a sync wants a source cut: by its watermark field, without the rows at or below `after`. */
export interface SyncOrder { field: string; after?: string | null }

/**
 * A source cut for a sync, where the runner caps the rows itself (a chain's base rows, a REST
 * connector's own row limit). Over `cap`, the rows at or below `after` (what the sync would skip
 * anyway) go first, then the oldest rows are kept, so what is left out is the newest. The cut says
 * where the rows it left out start (`droppedFrom`: the oldest stamp among them, null when one has
 * no stamp), so the sync can keep its watermark below them. At or under `cap` the rows stay as the
 * source sent them.
 */
export function cutOldestFirst<T>(rows: T[], cap: number, order: SyncOrder): { rows: T[]; truncated: boolean; droppedFrom?: string | null; skipped?: number } {
    if (rows.length <= cap) return { rows, truncated: false };
    const after = order.after || null;
    const fresh = after ? rows.filter((row) => { const s = stampOf(row, order.field); return s === null || s > after; }) : rows;
    const skipped = rows.length - fresh.length;
    const counted = skipped ? { skipped } : {};
    if (fresh.length <= cap) return { rows: fresh, truncated: false, ...counted };
    const stamped = oldestFirst(fresh, order.field);
    return { rows: stamped.slice(0, cap).map((s) => s.row), truncated: true, droppedFrom: stamped[cap].stamp, ...counted };
}

/** The highest watermark value across a set of rows, as a comparable ISO string. */
export function highWatermark(rows: unknown[], field: string | null | undefined, current: string | null = null): string | null {
    if (!field) return current;
    let best = current;
    for (const row of rows) {
        const iso = stampOf(row, field);
        if (iso && (!best || iso > best)) best = iso;
    }
    return best;
}
