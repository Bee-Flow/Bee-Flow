/** The investigation a stored answer carries: the server saves it as `swarm`, the phone reads it as `research`. */

import { readMessage } from './messageReader';

const STORED = {
    version: 2, runId: 'run-1', state: 'done', mode: 'research', reason: null, title: 'VAT on e-bikes',
    phases: [
        { id: 'plan', status: 'done', startedAt: 1, durationMs: 10 },
        { id: 'research', status: 'done', startedAt: 11, durationMs: 20 },
        { id: 'review', status: 'done', startedAt: 31, durationMs: 5 },
        { id: 'write', status: 'done', startedAt: 36, durationMs: 40 },
    ],
    steps: [{
        id: 's1', round: 1, question: 'Which rate applies?', sources: ['web'], status: 'done', startedAt: 12, durationMs: 900,
        activity: [{ callId: 'c1', kind: 'search', toolName: 'agent_search', label: 'vat e-bike', status: 'done', at: 13 }],
        findings: 'FINDINGS: 21%', error: null, toolCount: 1, depth: 'analysis', tier: 'thinking', modelId: 'think-model',
    }],
    sources: { found: 4, read: 2 }, review: { complete: true, added: 0, conflicts: [] }, citations: null, limitsHit: [],
    usage: { calls: 3, inputTokens: 100, outputTokens: 50 }, complexity: 'complex',
    models: { planner: { tier: 'fast', modelId: 'fast-model' }, reviewer: null, writer: { tier: 'deep_thinking', modelId: 'deep-model' } },
    startedAt: 1, durationMs: 80, error: null,
};

const row = (swarm: unknown) => readMessage({ id: 'a1', role: 'assistant', content: 'Answer', swarm });

describe('the research of a stored answer', () => {
    it('reads a version 2 snapshot (saved as `swarm`) into `research`, with the model of each step and of the writer', () => {
        const { research } = row(STORED);
        expect(research).toMatchObject({ runId: 'run-1', state: 'done', legacy: false, title: 'VAT on e-bikes', complexity: 'complex' });
        expect(research?.steps[0]).toMatchObject({ question: 'Which rate applies?', depth: 'analysis', tier: 'thinking', modelId: 'think-model', findings: 'FINDINGS: 21%' });
        expect(research?.models.writer).toEqual({ tier: 'deep_thinking', modelId: 'deep-model' });
        expect(research?.sources).toEqual({ found: 4, read: 2 });
    });

    it('reads a version 1 snapshot as the earlier version: its workers become steps, marked legacy', () => {
        const { research } = row({
            state: 'done', swarmId: 'sw', swarmName: 'Research', phases: ['research', 'write'], phaseStates: {}, startedAt: 5, durationMs: 90,
            workers: [
                { workerId: 'w1', role: 'researcher', name: 'Rates', tier: 'fast', modelId: 'old-model', status: 'done', content: 'Notes on rates', tools: [], startedAt: 6, durationMs: 40, error: null },
                { workerId: 'w2', role: 'writer', name: 'Writer', tier: 'fast', modelId: 'old-model', status: 'done', content: 'Final text', tools: [], startedAt: 50, durationMs: 40, error: null },
            ],
        });
        expect(research).toMatchObject({ legacy: true, complexity: null });
        expect(research?.steps).toHaveLength(1);
        expect(research?.steps[0]).toMatchObject({ question: 'Rates', findings: 'Notes on rates', status: 'done', depth: 'lookup', modelId: 'old-model' });
    });

    it('is absent for a plain answer and for junk', () => {
        expect(readMessage({ id: 'a1', role: 'assistant', content: 'Hi' }).research).toBeUndefined();
        expect(row('junk').research).toBeUndefined();
        expect(row(42).research).toBeUndefined();
        expect(row(null).research).toBeUndefined();
        expect(row([]).research).toBeUndefined();
    });
});
