import { describe, expect, it, vi } from 'vitest';
import { createErrorQueue, kindOfReply, pinnedBuild, REPORT_MAX } from './codeErrorReport';

/** Failures of code components go to the server's error counter in batches, as classes only. */

const BUILD = `sha256:${'b'.repeat(64)}`;

describe('codeErrorReport', () => {
    it('sends one batch per app after a pause, at most REPORT_MAX entries each', async () => {
        const post = vi.fn(async (_appId: string, _errors: unknown[]) => ({ recorded: 0 }));
        const timers: Array<() => void> = [];
        const queue = createErrorQueue(post, { schedule: (fn) => { timers.push(fn); } });
        for (let i = 0; i < REPORT_MAX + 5; i += 1) queue.report('app_a', { component: 'OrderTimeline', buildId: BUILD, kind: 'render' });
        queue.report('app_b', { component: 'Chart', buildId: null, kind: 'load' });
        expect(timers).toHaveLength(1);
        expect(post).not.toHaveBeenCalled();
        timers[0]();
        await Promise.resolve();
        await Promise.resolve();
        expect(post).toHaveBeenCalledTimes(2);
        expect(post.mock.calls.map((c) => [c[0], c[1].length])).toEqual([['app_a', REPORT_MAX], ['app_b', 1]]);
    });

    it('a refused call is counted by its class; the viewer\'s own rights are not a failure', () => {
        expect(['too_large', 'rate', 'busy', 'failed', 'bad_call', 'unknown', 'denied', 'unknown_measure'].map(kindOfReply))
            .toEqual(['too_large', 'rate', 'busy', 'call', 'call', 'call', null, null]);
        expect(pinnedBuild({ build: BUILD, tree: 'x' })).toBe(BUILD);
        expect(pinnedBuild(null)).toBeNull();
    });
});
