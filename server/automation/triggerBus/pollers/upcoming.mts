import { createHash } from 'node:crypto';

const MINUTE = 60_000;
const MAX_BATCH = 500;
const MAX_RECEIPTS = 5_000;

// A provider UID can be arbitrarily long. Keep legacy short keys readable.
function receiptKey(id: string): string {
    return id.length <= 128 ? id : '#' + createHash('sha256').update(id).digest('hex');
}

/**
 * Remember occurrences for as long as a poll could see them. Keeping only the
 * last N ids makes a busy calendar replay every event on every tick. Pre-upgrade
 * cursors had no times, so keep them through one complete lead window.
 * The poller stages this cursor alongside delivery in the same transaction.
 */
export class UpcomingWindow {
    private readonly now = Date.now();
    private readonly earliest: number;
    private readonly latest: number;
    private readonly receipts = new Map<string, number>();
    private produced = 0;
    private offset = 0;

    constructor(cursor: unknown, leadMinutes: number, graceMinutes = 0) {
        this.earliest = this.now - graceMinutes * MINUTE;
        this.latest = this.now + leadMinutes * MINUTE;
        if (typeof cursor === 'string' && cursor) this.restore(cursor);
    }

    private restore(cursor: string) {
        const previous: { firedIds?: unknown; starts?: unknown; offset?: number } = JSON.parse(cursor);
        if (!Array.isArray(previous?.firedIds)) throw new Error('Invalid upcoming event cursor');
        const { firedIds, starts, offset } = previous;
        if (offset && Number.isSafeInteger(offset) && offset > 0) this.offset = offset;
        for (const [index, id] of firedIds.entries()) {
            if (typeof id !== 'string' || !id) continue;
            const value = Array.isArray(starts) ? starts[index] : undefined;
            const start = typeof value === 'number' && Number.isFinite(value) ? value : this.latest;
            if (start >= this.earliest) this.receipts.set(receiptKey(id), start);
        }
    }

    get start(): string { return new Date(this.earliest).toISOString(); }
    // CalDAV and Google have exclusive, whole-second upper bounds. Check
    // exact eligibility in claim() so rounding cannot fire a reminder early.
    get end(): string { return new Date(this.latest + 1000).toISOString(); }
    get full(): boolean { return this.produced >= MAX_BATCH; }

    calendars(all: string[], cap: number): string[] {
        const begin = cap && cap < all.length && this.offset < all.length ? this.offset : 0;
        const end = cap ? begin + cap : all.length;
        this.offset = end < all.length ? end : 0;
        return all.slice(begin, end);
    }

    claim(id: string, when: string, status?: string | null): number | null {
        if (!id || !when || String(status).toLowerCase() === 'cancelled' || this.full) return null;
        const start = Date.parse(when);
        if (!Number.isFinite(start) || start < this.earliest || start > this.latest) return null;
        const key = receiptKey(id);
        if (this.receipts.has(key)) return null;
        if (this.receipts.size >= MAX_RECEIPTS) throw new Error('Upcoming calendar window too large');
        this.receipts.set(key, start);
        this.produced++;
        return Math.round((start - this.now) / MINUTE);
    }

    cursor(): string {
        return JSON.stringify({
            firedIds: [...this.receipts.keys()],
            starts: [...this.receipts.values()],
            offset: this.offset || undefined,
        });
    }
}
