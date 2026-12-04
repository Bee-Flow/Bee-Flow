import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderQueue } from './renderQueue';
import type { RenderJob } from './pdfTypes';

/** A job that finishes when the test says so. */
function controlled() {
    let finish: () => void = () => {};
    let fail: (err: unknown) => void = () => {};
    const promise = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
    const job: RenderJob & { cancel: ReturnType<typeof vi.fn<() => void>> } = { promise, cancel: vi.fn<() => void>() };
    return { job, finish, fail };
}

const flush = () => new Promise<void>((r) => { setTimeout(r, 0); });

afterEach(() => { vi.useRealTimers(); });

describe('renderQueue', () => {
    it('runs no more than its concurrency at once and starts the next when one finishes', async () => {
        const queue = createRenderQueue({ concurrency: 2 });
        const jobs = [controlled(), controlled(), controlled(), controlled()];
        const starts = jobs.map((c) => vi.fn(() => c.job));
        starts.forEach((s) => queue.schedule(s, false));
        expect(starts.map((s) => s.mock.calls.length)).toEqual([1, 1, 0, 0]);
        expect(queue.running()).toBe(2);
        jobs[0]?.finish();
        await flush();
        expect(starts.map((s) => s.mock.calls.length)).toEqual([1, 1, 1, 0]);
        jobs[1]?.fail(new Error('broken page'));
        await flush();
        expect(starts.map((s) => s.mock.calls.length)).toEqual([1, 1, 1, 1]);
        expect(queue.running()).toBe(2);
    });

    it('starts the pages in view before the pages only near it', async () => {
        const queue = createRenderQueue({ concurrency: 1 });
        const first = controlled();
        queue.schedule(() => first.job, false);
        const order: string[] = [];
        queue.schedule(() => { order.push('near'); return controlled().job; }, false);
        const later = queue.schedule(() => { order.push('was near, now in view'); return controlled().job; }, false);
        queue.schedule(() => { order.push('in view'); return controlled().job; }, true);
        later.setUrgent(true);
        first.finish();
        await flush();
        expect(order).toEqual(['was near, now in view']);
    });

    it('never starts a page that was cancelled before its turn', async () => {
        const queue = createRenderQueue({ concurrency: 1 });
        const first = controlled();
        queue.schedule(() => first.job, true);
        const skipped = vi.fn(() => controlled().job);
        const ticket = queue.schedule(skipped, true);
        ticket.cancel();
        expect(queue.pending()).toBe(0);
        first.finish();
        await flush();
        expect(skipped).not.toHaveBeenCalled();
    });

    it('cancels a running job and frees its slot at once', () => {
        const queue = createRenderQueue({ concurrency: 1 });
        const running = controlled();
        const ticket = queue.schedule(() => running.job, true);
        const next = vi.fn(() => controlled().job);
        queue.schedule(next, true);
        ticket.cancel();
        expect(running.job.cancel).toHaveBeenCalledTimes(1);
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('waits the settle time before starting, so a page flung past is never started', () => {
        vi.useFakeTimers();
        const queue = createRenderQueue({ concurrency: 2, settleMs: 50 });
        const flungPast = vi.fn(() => controlled().job);
        const stays = vi.fn(() => controlled().job);
        const ticket = queue.schedule(flungPast, true);
        queue.schedule(stays, true);
        vi.advanceTimersByTime(30);
        ticket.cancel();
        vi.advanceTimersByTime(30);
        expect(flungPast).not.toHaveBeenCalled();
        expect(stays).toHaveBeenCalledTimes(1);
    });

    it('clear cancels what runs and drops what waits', () => {
        const queue = createRenderQueue({ concurrency: 1 });
        const running = controlled();
        queue.schedule(() => running.job, true);
        const waiting = vi.fn(() => controlled().job);
        queue.schedule(waiting, true);
        queue.clear();
        expect(running.job.cancel).toHaveBeenCalled();
        expect(waiting).not.toHaveBeenCalled();
        expect(queue.running()).toBe(0);
        expect(queue.pending()).toBe(0);
    });
});
