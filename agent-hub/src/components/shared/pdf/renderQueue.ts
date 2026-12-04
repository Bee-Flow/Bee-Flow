import type { RenderJob } from './pdfTypes';

export interface RenderTicket {
    /** In view (true) or only near it: the pages in view start first. */
    setUrgent(urgent: boolean): void;
    /** Drop it before it starts, or cancel it while it runs. */
    cancel(): void;
}

export interface RenderQueue {
    /** Start `start` when a slot is free and nothing more urgent waits. */
    schedule(start: () => RenderJob, urgent: boolean): RenderTicket;
    running(): number;
    pending(): number;
    /** Cancel everything (the document closed). */
    clear(): void;
}

export interface RenderQueueOptions {
    /** Renders at once. */
    concurrency?: number;
    /**
     * How long a request waits before it may start. A page that a fast scroll carries past within this time
     * is dropped without ever being started (and cancelled).
     */
    settleMs?: number;
}

interface Waiting {
    start: () => RenderJob;
    urgent: boolean;
    ready: boolean;
    seq: number;
    timer: ReturnType<typeof setTimeout> | null;
    /** Set once it runs. */
    job: RenderJob | null;
}

/**
 * Page renders of one document, a few at a time. Painting a page is main-thread work in pdf.js: started for
 * every page a fling passes, they run side by side and the scroll stutters. Here the pages in view go first,
 * then the pages near it, in the order they asked; a page that left before its turn is simply forgotten.
 */
export function createRenderQueue({ concurrency = 2, settleMs = 0 }: RenderQueueOptions = {}): RenderQueue {
    const waiting = new Set<Waiting>();
    const active = new Set<Waiting>();
    let seq = 0;

    const next = (): Waiting | null => {
        let best: Waiting | null = null;
        for (const w of waiting) {
            if (!w.ready) continue;
            if (!best || (w.urgent && !best.urgent) || (w.urgent === best.urgent && w.seq < best.seq)) best = w;
        }
        return best;
    };

    const finish = (w: Waiting) => {
        if (active.delete(w)) pump();
    };

    const run = (w: Waiting) => {
        waiting.delete(w);
        try {
            w.job = w.start();
        } catch {
            // The caller's own start failed before a job existed; it reports that itself. The slot stays free.
            return;
        }
        active.add(w);
        w.job.promise.then(() => finish(w), () => finish(w));
    };

    function pump() {
        while (active.size < concurrency) {
            const w = next();
            if (!w) return;
            run(w);
        }
    }

    return {
        schedule(start, urgent) {
            seq += 1;
            const w: Waiting = { start, urgent, ready: settleMs <= 0, seq, timer: null, job: null };
            waiting.add(w);
            if (w.ready) pump();
            else w.timer = setTimeout(() => { w.timer = null; w.ready = true; pump(); }, settleMs);
            return {
                setUrgent(u) { w.urgent = u; },
                cancel() {
                    if (w.timer) clearTimeout(w.timer);
                    waiting.delete(w);
                    if (!active.has(w)) return;
                    w.job?.cancel();
                    // Its slot is free at once: a cancelled job only has its last step left to unwind.
                    finish(w);
                },
            };
        },
        running: () => active.size,
        pending: () => waiting.size,
        clear() {
            for (const w of waiting) if (w.timer) clearTimeout(w.timer);
            waiting.clear();
            const jobs = [...active];
            active.clear();
            for (const w of jobs) w.job?.cancel();
        },
    };
}
