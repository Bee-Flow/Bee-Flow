import { describe, expect, it } from 'vitest';

import { dispatchSSEEvent } from '../dispatch';
import { swarmHandlers } from './swarm';
import { RESEARCH_EVENTS, readResearchSnapshot } from '../../research/researchModel';
import { partial, stub } from '@/test/mocks';

const ID = 'assistant-1';

/** Runs events through the real dispatcher against a user message and the in-flight assistant message. */
function stream(events: Array<[string, Record<string, unknown>]>, extra: Record<string, unknown> = {}) {
    let messages: Record<string, unknown>[] = [
        { id: 'user-1', role: 'user', content: 'q' },
        { id: 'old', role: 'assistant', content: 'earlier', swarm: { version: 2, runId: 'old-run', state: 'done' } },
        { id: ID, role: 'assistant', content: '', isStreaming: true, ...extra },
    ];
    const ctx = {
        setMessages: (fn: (m: typeof messages) => typeof messages) => { messages = fn(messages); },
        tRef: { current: (k: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : k) },
    };
    const ids = {
        assistantMsgId: ID, activeIdRef: { current: ID }, contentRef: { current: '' },
        flusher: { flushNow: () => {}, cancel: () => {} }, workRef: { current: null },
    };
    for (const [event, data] of events) {
        dispatchSSEEvent(stub<Parameters<typeof dispatchSSEEvent>[0]>(ctx), event, data, partial<Parameters<typeof dispatchSSEEvent>[3]>(ids));
    }
    return messages;
}

describe('swarm handlers', () => {
    it('handle exactly the research events', () => {
        expect(Object.keys(swarmHandlers).sort()).toEqual([...RESEARCH_EVENTS].sort());
    });

    it('update only the in-flight assistant message', () => {
        const [user, old, live] = stream([
            ['swarm_started', { version: 2, runId: 'run-1', startedAt: 1 }],
            ['swarm_phase_started', { phaseId: 'plan', startedAt: 2 }],
        ]);
        expect(user.swarm).toBeUndefined();
        expect(old.swarm).toEqual({ version: 2, runId: 'old-run', state: 'done' });
        const view = readResearchSnapshot(live.swarm);
        expect(view).toMatchObject({ runId: 'run-1', state: 'running' });
        expect(view?.phases[0]?.status).toBe('active');
    });

    it('a worker_completed before worker_started still shows the step', () => {
        const [, , live] = stream([
            ['swarm_started', { version: 2, runId: 'run-1', startedAt: 1 }],
            ['swarm_worker_completed', { workerId: 's1', status: 'failed', durationMs: 4, findings: '', error: 'model_error', toolCount: 0 }],
            ['swarm_worker_started', { workerId: 's1', stepId: 's1', round: 1, startedAt: 1 }],
        ]);
        const steps = readResearchSnapshot(live.swarm)?.steps ?? [];
        expect(steps.map(s => s.id)).toEqual(['s1']);
        expect(steps[0]?.error).toBe('model_error');
    });

    it('an event before swarm_started opens a view instead of being lost', () => {
        const [, , live] = stream([['swarm_sources', { found: 3, read: 1 }]]);
        expect(readResearchSnapshot(live.swarm)?.sources).toEqual({ found: 3, read: 1 });
    });
});

describe('the end of a research turn', () => {
    const running: Array<[string, Record<string, unknown>]> = [
        ['swarm_started', { version: 2, runId: 'run-1', startedAt: 1 }],
        ['swarm_phase_started', { phaseId: 'research', startedAt: 2 }],
        ['swarm_worker_started', { workerId: 's1', stepId: 's1', startedAt: 2 }],
    ];

    it('an error closes the view as failed with no spinner left', () => {
        const [, , live] = stream([...running, ['error', { error: 'The investigation could not be completed.', code: 'research_failed' }]]);
        const view = readResearchSnapshot(live.swarm);
        expect(view?.state).toBe('failed');
        expect(view?.phases.some(p => p.status === 'active')).toBe(false);
        expect(view?.steps.some(s => s.status === 'running')).toBe(false);
        expect(live.isError).toBe(true);
    });

    it('a done while still running closes the view as stopped', () => {
        const [, , live] = stream([...running, ['done', { conversationId: 'c1' }]], { content: 'answer' });
        const view = readResearchSnapshot(live.swarm);
        expect(view?.state).toBe('stopped');
        expect(view?.phases.some(p => p.status === 'active')).toBe(false);
    });

    it('a done after swarm_completed keeps the finished view', () => {
        const [, , live] = stream([
            ...running,
            ['swarm_completed', { state: 'done', durationMs: 10, limitsHit: [], citations: null, error: null }],
            ['done', { conversationId: 'c1' }],
        ]);
        expect(readResearchSnapshot(live.swarm)?.state).toBe('done');
    });
});
