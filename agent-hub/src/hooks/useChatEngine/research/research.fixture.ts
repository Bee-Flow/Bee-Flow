/**
 * Investigate views for the card, panel and sheet tests of both clients, built through the real event rules.
 * Copied byte for byte to mobile/src/shared/stream/mirror/ with the rules (npm run gen:shared).
 */

import { applyResearchEvent, type ResearchView } from './researchModel';

export const T0 = 1_700_000_000_000;

// Run data, not screen text: kept out of object literals the i18n guard reads as copy.
const TITLE = 'VAT on e-bikes';
const SEARCH = 'vat e-bike';
const PAGE = 'example.org/vat';

export type Frame = [string, Record<string, unknown>];

export function viewFrom(frames: Frame[], now = T0): ResearchView {
    const view = frames.reduce<ResearchView | null>((v, [name, data]) => applyResearchEvent(v, name, data, now), null);
    if (!view) throw new Error('no view');
    return view;
}

export const started: Frame = ['swarm_started', {
    version: 2, runId: 'run-1', startedAt: T0, phases: ['plan', 'research', 'review', 'write'],
    models: { planner: { tier: 'fast', modelId: 'model-fast' }, reviewer: null, writer: null },
}];

export const plan = (mode = 'research', reason = ''): Frame => ['swarm_plan', {
    mode, reason, title: TITLE, complexity: 'normal',
    steps: [
        { id: 's1', round: 1, question: 'Which VAT rate applies to e-bikes?', sources: ['web'], depth: 'lookup' },
        { id: 's2', round: 1, question: 'Which exceptions exist?', sources: ['web', 'internal'], depth: 'analysis' },
    ],
}];

export const phase = (phaseId: string, status?: string): Frame => (status
    ? ['swarm_phase_completed', { phaseId, status, durationMs: 1000 }]
    : ['swarm_phase_started', { phaseId, startedAt: T0 }]);

/** A run in its research phase: s1 is searching, s2 waits, 12 sources found and 4 read. */
export function researching(): ResearchView {
    return viewFrom([
        started, phase('plan'), plan(), phase('plan', 'done'), phase('research'),
        ['swarm_worker_started', { workerId: 's1', stepId: 's1', round: 1, startedAt: T0, tier: 'fast', modelId: 'model-fast' }],
        ['swarm_worker_tool', { workerId: 's1', callId: 'c1', kind: 'search', toolName: 'agent_search', label: SEARCH, status: 'start', at: T0 }],
        ['swarm_sources', { found: 12, read: 4 }],
    ]);
}

/** The same run finished: both steps done, a follow-up from the check, one link not among the sources. */
export function finished(over: Partial<ResearchView> = {}): ResearchView {
    const live = viewFrom([
        started, plan(),
        ['swarm_worker_started', { workerId: 's2', stepId: 's2', round: 1, startedAt: T0, tier: 'thinking', modelId: 'model-think' }],
        ['swarm_worker_tool', { workerId: 's2', callId: 'c2', kind: 'read', toolName: 'read_url', label: PAGE, status: 'done', at: T0 }],
        ['swarm_worker_completed', { workerId: 's1', status: 'done', durationMs: 4000, findings: 'FINDINGS: 21% — see [the rules](https://example.org/vat).', error: null, toolCount: 2 }],
        ['swarm_worker_completed', { workerId: 's2', status: 'done', durationMs: 5000, findings: '', error: 'empty', toolCount: 1 }],
        ['swarm_review', { complete: false, added: 1, conflicts: ['Two sites give different dates'] }],
        ['swarm_sources', { found: 12, read: 5 }],
    ]);
    return {
        ...live,
        state: 'done',
        durationMs: 75_000,
        phases: live.phases.map((p) => ({ ...p, status: 'done' as const })),
        citations: { links: 3, matched: 2, unmatched: ['https://elsewhere.example'] },
        usage: { calls: 6, inputTokens: 1000, outputTokens: 234 },
        models: { ...live.models, writer: { tier: 'deep_thinking', modelId: 'model-deep' } },
        ...over,
    };
}
