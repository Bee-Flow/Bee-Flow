import { describe, expect, it } from 'vitest';
import {
    RESEARCH_EVENTS, RESEARCH_PHASES, applyResearchEvent, emptyResearch, endResearchView, findResearchMessage,
    readResearchSnapshot, researchHeadline, researchProgress, splitElapsed, type ResearchView,
} from './researchModel';

const T0 = 1_000_000;

function run(events: Array<[string, unknown]>, start: ResearchView | null = null): ResearchView | null {
    return events.reduce<ResearchView | null>((view, [name, data], i) => applyResearchEvent(view, name, data, T0 + i * 1000), start);
}

const started: [string, unknown] = ['swarm_started', {
    version: 2, runId: 'run-1', startedAt: 5, phases: RESEARCH_PHASES,
    models: { planner: { tier: 'fast', modelId: 'm-fast' }, reviewer: null, writer: null },
}];
const plan: [string, unknown] = ['swarm_plan', {
    mode: 'research', reason: '', title: 'VAT rates', complexity: 'complex',
    steps: [
        { id: 's1', round: 1, question: 'What is the rate?', sources: ['web'], depth: 'lookup' },
        { id: 's2', round: 1, question: 'Which exceptions?', sources: ['web', 'internal', 'bogus'], depth: 'analysis' },
    ],
}];

describe('researchModel events', () => {
    it('lists the ten stream events and the four phases', () => {
        expect(RESEARCH_EVENTS).toHaveLength(10);
        expect(RESEARCH_PHASES).toEqual(['plan', 'research', 'review', 'write']);
    });

    it('swarm_started makes a fresh running view with pending phases', () => {
        const view = run([started]);
        expect(view).toMatchObject({ runId: 'run-1', state: 'running', startedAt: 5, liveStartedAt: T0, legacy: false });
        expect(view?.phases.map(p => p.status)).toEqual(['pending', 'pending', 'pending', 'pending']);
        expect(view?.models.planner).toEqual({ tier: 'fast', modelId: 'm-fast' });
    });

    it('phase events set status, start and duration; write carries the writer model', () => {
        const view = run([
            started,
            ['swarm_phase_started', { phaseId: 'plan', startedAt: 10 }],
            ['swarm_phase_completed', { phaseId: 'plan', status: 'done', durationMs: 900 }],
            ['swarm_phase_started', { phaseId: 'write', startedAt: 20, tier: 'deep_thinking', modelId: 'm-deep' }],
        ]);
        expect(view?.phases[0]).toEqual({ id: 'plan', status: 'done', startedAt: 10, durationMs: 900 });
        expect(view?.phases[3]).toMatchObject({ status: 'active', startedAt: 20 });
        expect(view?.models.writer).toEqual({ tier: 'deep_thinking', modelId: 'm-deep' });
    });

    it('swarm_plan sets mode, title, complexity and steps with depth', () => {
        const view = run([started, plan]);
        expect(view).toMatchObject({ mode: 'research', title: 'VAT rates', complexity: 'complex' });
        expect(view?.steps.map(s => [s.id, s.status, s.depth])).toEqual([['s1', 'pending', 'lookup'], ['s2', 'pending', 'analysis']]);
        expect(view?.steps[1]?.sources).toEqual(['web', 'internal']);
    });

    it('a second plan merges by id: known steps keep status, activity and findings', () => {
        const view = run([
            started, plan,
            ['swarm_worker_started', { workerId: 's1', stepId: 's1', round: 1, startedAt: 30, tier: 'fast', modelId: 'm-fast' }],
            ['swarm_worker_tool', { workerId: 's1', callId: 'c1', kind: 'search', toolName: 'agent_search', label: 'vat', status: 'start', at: 31 }],
            ['swarm_worker_completed', { workerId: 's1', status: 'done', durationMs: 100, findings: 'FINDINGS: 21%', error: null, toolCount: 1 }],
            ['swarm_plan', { ...(plan[1] as object), steps: [
                { id: 's1', round: 1, question: 'What is the rate?', sources: ['web'], depth: 'lookup' },
                { id: 'f1', round: 2, question: 'Since when?', sources: ['web'], depth: 'lookup' },
            ] }],
        ]);
        const s1 = view?.steps.find(s => s.id === 's1');
        expect(s1).toMatchObject({ status: 'done', findings: 'FINDINGS: 21%', toolCount: 1, tier: 'fast', modelId: 'm-fast' });
        expect(s1?.activity).toHaveLength(1);
        expect(view?.steps.find(s => s.id === 'f1')).toMatchObject({ status: 'pending', round: 2 });
        expect(view?.steps.some(s => s.id === 's2')).toBe(false);
    });

    it('swarm_worker_tool upserts by callId and keeps the last 40', () => {
        const events: Array<[string, unknown]> = [started, plan];
        for (let i = 0; i < 45; i += 1) {
            events.push(['swarm_worker_tool', { workerId: 's1', callId: `c${i}`, kind: 'read', toolName: 'read_url', label: `p${i}`, status: 'start', at: i }]);
        }
        events.push(['swarm_worker_tool', { workerId: 's1', callId: 'c44', kind: 'read', toolName: 'read_url', label: 'p44', status: 'done', at: 99 }]);
        const step = run(events)?.steps[0];
        expect(step?.activity).toHaveLength(40);
        expect(step?.activity[0]?.callId).toBe('c5');
        expect(step?.activity.at(-1)).toMatchObject({ callId: 'c44', status: 'done' });
        expect(step?.status).toBe('running');
    });

    it('swarm_sources keeps the maximum seen', () => {
        const view = run([started, ['swarm_sources', { found: 5, read: 3 }], ['swarm_sources', { found: 4, read: 6 }]]);
        expect(view?.sources).toEqual({ found: 5, read: 6 });
    });

    it('swarm_review sets the review with capped conflicts', () => {
        const view = run([started, ['swarm_review', { complete: false, added: 2, conflicts: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }]]);
        expect(view?.review).toEqual({ complete: false, added: 2, conflicts: ['a', 'b', 'c', 'd', 'e', 'f'] });
    });

    it('swarm_completed replaces the view with the snapshot and keeps liveStartedAt', () => {
        const live = run([started, plan]);
        const snapshot = { ...live, state: 'done', durationMs: 4000, citations: { links: 2, matched: 1, unmatched: ['https://x'] } };
        const view = applyResearchEvent(live, 'swarm_completed', { state: 'done', snapshot }, T0 + 9000);
        expect(view).toMatchObject({ state: 'done', durationMs: 4000, liveStartedAt: T0, legacy: false });
        expect(view?.citations?.unmatched).toEqual(['https://x']);
    });

    it('swarm_completed without a readable snapshot sets the summary fields', () => {
        const view = run([started, ['swarm_completed', { state: 'failed', durationMs: 50, limitsHit: ['time', 'nope'], citations: null, error: 'no_findings' }]]);
        expect(view).toMatchObject({ state: 'failed', durationMs: 50, limitsHit: ['time'], error: 'no_findings' });
    });
});

describe('researchModel out-of-order and junk', () => {
    it('an event before swarm_started creates an empty view first', () => {
        const view = applyResearchEvent(null, 'swarm_phase_started', { phaseId: 'plan', startedAt: 1 }, T0);
        expect(view).toMatchObject({ state: 'running', liveStartedAt: T0 });
        expect(view?.phases[0]?.status).toBe('active');
    });

    it('worker_completed before worker_started creates the step', () => {
        const view = run([started, ['swarm_worker_completed', { workerId: 's9', status: 'failed', durationMs: 5, findings: '', error: 'model_error', toolCount: 0 }]]);
        expect(view?.steps).toHaveLength(1);
        expect(view?.steps[0]).toMatchObject({ id: 's9', status: 'failed', error: 'model_error' });
    });

    it('a step that started before the plan stays visible after it', () => {
        const view = run([started, ['swarm_worker_started', { workerId: 'x1', stepId: 'x1', round: 1, startedAt: 1 }], plan]);
        expect(view?.steps.map(s => s.id)).toEqual(['s1', 's2', 'x1']);
    });

    it('unknown events and junk data leave the view unchanged', () => {
        const view = run([started]);
        expect(applyResearchEvent(view, 'swarm_worker_content', { delta: 'x' }, T0)).toBe(view);
        expect(applyResearchEvent(view, 'swarm_plan', 'junk', T0)).toBe(view);
        expect(applyResearchEvent(view, 'swarm_plan', [1, 2], T0)).toBe(view);
        expect(applyResearchEvent(null, 'swarm_plan', null, T0)).toBeNull();
        expect(applyResearchEvent(view, 'swarm_phase_started', { phaseId: 'nope' }, T0)).toBe(view);
        expect(applyResearchEvent(view, 'swarm_worker_tool', { workerId: 's1' }, T0)).toBe(view);
    });

    it('clips strings and rejects non-finite numbers', () => {
        const view = run([started, ['swarm_plan', {
            mode: 'research', title: 't'.repeat(500), steps: [{ id: 's1', question: 'q'.repeat(900), sources: [] }],
        }], ['swarm_worker_completed', { workerId: 's1', status: 'done', durationMs: Number.NaN, findings: 'f'.repeat(30000) }],
        ['swarm_sources', { found: Number.POSITIVE_INFINITY, read: -3 }]]);
        expect(view?.title).toHaveLength(200);
        expect(view?.steps[0]?.question).toHaveLength(600);
        expect(view?.steps[0]?.findings).toHaveLength(20000);
        expect(view?.steps[0]?.durationMs).toBeNull();
        expect(view?.sources).toEqual({ found: 0, read: 0 });
    });
});

describe('endResearchView', () => {
    const live = run([
        started, plan,
        ['swarm_phase_started', { phaseId: 'research', startedAt: 1 }],
        ['swarm_worker_started', { workerId: 's1', stepId: 's1', startedAt: 1 }],
    ]);

    it('stop: active phase skipped, pending skipped, open steps stopped', () => {
        const view = endResearchView(live, 'stopped', T0 + 10_000);
        expect(view?.state).toBe('stopped');
        expect(view?.durationMs).toBe(10_000);
        expect(view?.phases.map(p => p.status)).toEqual(['skipped', 'skipped', 'skipped', 'skipped']);
        expect(view?.steps.map(s => s.status)).toEqual(['stopped', 'stopped']);
        expect(view?.error).toBeNull();
    });

    it('error: active phase failed and open steps failed', () => {
        const view = endResearchView(live, 'failed', T0 + 10_000);
        expect(view?.state).toBe('failed');
        expect(view?.phases[1]?.status).toBe('failed');
        expect(view?.steps.map(s => s.status)).toEqual(['failed', 'failed']);
        expect(view?.error).toBe('turn_error');
    });

    it('is a no-op unless running', () => {
        const done = { ...(live as ResearchView), state: 'done' as const };
        expect(endResearchView(done, 'failed', T0)).toBe(done);
        expect(endResearchView(null, 'stopped', T0)).toBeNull();
    });
});

describe('progress, headline and elapsed', () => {
    it('counts steps, never phases', () => {
        const view = run([
            started, plan,
            ['swarm_phase_started', { phaseId: 'research' }],
            ['swarm_worker_started', { workerId: 's1', stepId: 's1' }],
            ['swarm_worker_completed', { workerId: 's2', status: 'failed' }],
            ['swarm_sources', { found: 7, read: 2 }],
        ]) as ResearchView;
        expect(researchProgress(view, T0 + 60_000)).toEqual({
            phase: 'research', stepsDone: 1, stepsTotal: 2, running: 1, found: 7, read: 2, elapsedMs: 60_000,
        });
    });

    it('maps every state to a headline', () => {
        const base = emptyResearch(T0);
        const withPhase = (id: string) => applyResearchEvent(base, 'swarm_phase_started', { phaseId: id }, T0) as ResearchView;
        expect(researchHeadline(base)).toBe('planning');
        expect(researchHeadline(withPhase('plan'))).toBe('planning');
        expect(researchHeadline(withPhase('research'))).toBe('researching');
        expect(researchHeadline(withPhase('review'))).toBe('reviewing');
        expect(researchHeadline(withPhase('write'))).toBe('writing');
        expect(researchHeadline({ ...base, state: 'done', mode: 'research' })).toBe('done');
        expect(researchHeadline({ ...base, state: 'failed' })).toBe('failed');
        expect(researchHeadline({ ...base, state: 'stopped' })).toBe('stopped');
        expect(researchHeadline({ ...base, mode: 'answer' })).toBe('answer');
        expect(researchHeadline({ ...base, mode: 'answer', reason: 'no_sources' })).toBe('no_sources');
        expect(researchHeadline({ ...base, state: 'done', mode: 'clarify' })).toBe('clarify');
    });

    it('splits elapsed time', () => {
        expect(splitElapsed(125_900)).toEqual({ m: 2, s: 5 });
        expect(splitElapsed(-5)).toEqual({ m: 0, s: 0 });
        expect(splitElapsed(Number.NaN)).toEqual({ m: 0, s: 0 });
    });
});

describe('readResearchSnapshot', () => {
    it('reads a v2 snapshot and is idempotent on a view', () => {
        const live = run([started, plan]) as ResearchView;
        const once = readResearchSnapshot(JSON.parse(JSON.stringify(live)));
        expect(once).toEqual(live);
        expect(readResearchSnapshot(once)).toEqual(once);
    });

    it('fills defaults for missing fields and always has four phases in order', () => {
        const view = readResearchSnapshot({ version: 2, runId: 'r', phases: [{ id: 'write', status: 'done' }, { id: 'zzz' }] });
        expect(view?.phases.map(p => [p.id, p.status])).toEqual([['plan', 'pending'], ['research', 'pending'], ['review', 'pending'], ['write', 'done']]);
        expect(view).toMatchObject({ state: 'done', mode: null, complexity: null, steps: [], legacy: false });
        expect(view?.models).toEqual({ planner: null, reviewer: null, writer: null });
    });

    it('maps a v1 snapshot to a legacy view', () => {
        const view = readResearchSnapshot({
            state: 'done', swarmId: 'research', phases: [{ id: 'research' }], phaseStates: {}, startedAt: 7, durationMs: 900,
            workers: {
                r1: { workerId: 'r1', role: 'researcher', name: 'Market', status: 'done', content: 'notes', durationMs: 300, modelId: 'old-m' },
                r2: { workerId: 'r2', role: 'researcher', name: 'Rules', status: 'failed', content: '', durationMs: 10 },
                w: { workerId: 'w', role: 'writer', name: 'Writer', status: 'done', content: 'answer' },
            },
        });
        expect(view).toMatchObject({ version: 2, legacy: true, mode: 'research', title: '', state: 'done', complexity: null, durationMs: 900 });
        expect(view?.sources).toEqual({ found: 0, read: 0 });
        expect(view?.phases.map(p => p.status)).toEqual(['skipped', 'done', 'skipped', 'done']);
        expect(view?.steps.map(s => [s.question, s.findings, s.status, s.depth, s.tier, s.modelId])).toEqual([
            ['Market', 'notes', 'done', 'lookup', null, 'old-m'],
            ['Rules', '', 'failed', 'lookup', null, null],
        ]);
        expect(readResearchSnapshot(view)).toEqual(view);
    });

    it('returns null for junk', () => {
        for (const junk of [null, undefined, 'x', 3, [], {}, { version: 3 }, { state: 'done' }]) {
            expect(readResearchSnapshot(junk)).toBeNull();
        }
    });
});

describe('findResearchMessage', () => {
    it('finds the view by run id, newest first', () => {
        const a = { id: 'a', swarm: { version: 2, runId: 'r1', title: 'old' } };
        const b: { id: string; swarm?: unknown } = { id: 'b' };
        const c = { id: 'c', swarm: { version: 2, runId: 'r2', title: 'new' } };
        expect(findResearchMessage([a, b, c], 'r1')?.title).toBe('old');
        expect(findResearchMessage([a, b, c], 'r2')?.title).toBe('new');
        expect(findResearchMessage([a, b, c], 'nope')).toBeNull();
        expect(findResearchMessage([a], '')).toBeNull();
    });
});
