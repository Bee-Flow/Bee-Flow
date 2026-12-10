/**
 * The Investigate tier's live view and stored snapshot: the pure rules that turn
 * the `swarm_*` stream events into a view, read a stored `swarm` field (the v2
 * snapshot and the old v1 shape, researchRead.ts) and close a view on stop or error.
 *
 * It imports only its siblings (researchTypes.ts, researchRead.ts) on purpose: the
 * three files are copied byte for byte to mobile/src/shared/stream/mirror/
 * (npm run gen:shared), so the web's research card and the phone's adapter and
 * card follow the same rules.
 */

import type {
    ResearchEventName, ResearchHeadline, ResearchPhase, ResearchPhaseId, ResearchPhaseStatus, ResearchProgress,
    ResearchStep, ResearchView,
} from './researchTypes';
import {
    CLIP, MAX_STEPS, RESEARCH_ACTIVITY_MAX, RESEARCH_PHASES, count, emptyResearch, isRec, listOf, newStep, num, oneOf,
    readActivity, readCitations, readModelUse, readModels, readResearchSnapshot, readReview, readStep, round, text,
    textOrNull, type Rec,
} from './researchRead';

export * from './researchTypes';
export { RESEARCH_ACTIVITY_MAX, RESEARCH_PHASES, emptyResearch, readResearchSnapshot } from './researchRead';

export const RESEARCH_EVENTS: readonly ResearchEventName[] = [
    'swarm_started', 'swarm_phase_started', 'swarm_phase_completed', 'swarm_plan',
    'swarm_worker_started', 'swarm_worker_tool', 'swarm_worker_completed',
    'swarm_sources', 'swarm_review', 'swarm_completed',
];

function setPhase(view: ResearchView, id: ResearchPhaseId, patch: Partial<ResearchPhase>): ResearchView {
    return { ...view, phases: view.phases.map(p => (p.id === id ? { ...p, ...patch } : p)) };
}
function upsertStep(view: ResearchView, id: string, patch: (step: ResearchStep) => ResearchStep): ResearchView {
    const known = view.steps.some(s => s.id === id);
    if (!known && view.steps.length >= MAX_STEPS) return view;
    const steps = known ? view.steps.map(s => (s.id === id ? patch(s) : s)) : [...view.steps, patch(newStep(id))];
    return { ...view, steps };
}

function planSteps(view: ResearchView, raw: unknown): ResearchStep[] {
    const incoming = Array.isArray(raw) ? raw : [];
    const merged: ResearchStep[] = [];
    for (const item of incoming) {
        const read = readStep(item);
        if (!read || merged.some(s => s.id === read.id)) continue;
        const known = view.steps.find(s => s.id === read.id);
        const base = known ?? newStep(read.id);
        merged.push({ ...base, round: read.round, question: read.question, sources: read.sources, depth: read.depth });
    }
    // A step whose worker events arrived before the plan stays visible.
    const started = view.steps.filter(s => s.status !== 'pending' && !merged.some(m => m.id === s.id));
    return [...merged, ...started].slice(0, MAX_STEPS);
}

function applyPhaseStarted(view: ResearchView, d: Rec, now: number): ResearchView {
    const id = oneOf(d.phaseId, RESEARCH_PHASES);
    if (!id) return view;
    const next = setPhase(view, id, { status: 'active', startedAt: num(d.startedAt) ?? now, durationMs: null });
    const writer = id === 'write' ? readModelUse(d) : null;
    return writer ? { ...next, models: { ...next.models, writer } } : next;
}

function applyWorkerTool(view: ResearchView, d: Rec): ResearchView {
    const id = textOrNull(d.workerId, CLIP.id);
    const activity = readActivity(d);
    if (!id || !activity) return view;
    return upsertStep(view, id, s => {
        const known = s.activity.some(a => a.callId === activity.callId);
        const list = known ? s.activity.map(a => (a.callId === activity.callId ? activity : a)) : [...s.activity, activity];
        const status = s.status === 'pending' ? 'running' : s.status;
        return { ...s, status, activity: list.slice(-RESEARCH_ACTIVITY_MAX) };
    });
}

function applyCompleted(view: ResearchView, d: Rec): ResearchView {
    const snapshot = readResearchSnapshot(d.snapshot);
    if (snapshot) return { ...snapshot, legacy: false, liveStartedAt: view.liveStartedAt };
    return {
        ...view,
        state: oneOf(d.state, ['done', 'failed'] as const) ?? 'done',
        durationMs: num(d.durationMs) ?? view.durationMs,
        limitsHit: listOf(d.limitsHit, ['time', 'tokens'] as const),
        citations: readCitations(d.citations),
        error: textOrNull(d.error, CLIP.label),
    };
}

type Reducer = (view: ResearchView, d: Rec, now: number) => ResearchView;

const REDUCERS: Record<Exclude<ResearchEventName, 'swarm_started'>, Reducer> = {
    swarm_phase_started: applyPhaseStarted,
    swarm_phase_completed(view, d) {
        const id = oneOf(d.phaseId, RESEARCH_PHASES);
        if (!id) return view;
        const status = oneOf(d.status, ['done', 'skipped', 'failed'] as const) ?? 'done';
        return setPhase(view, id, { status, durationMs: num(d.durationMs) });
    },
    swarm_plan(view, d) {
        return {
            ...view,
            mode: oneOf(d.mode, ['research', 'answer', 'clarify'] as const) ?? view.mode,
            reason: textOrNull(d.reason, CLIP.label),
            title: text(d.title, CLIP.title) || view.title,
            complexity: oneOf(d.complexity, ['simple', 'normal', 'complex'] as const) ?? view.complexity,
            steps: planSteps(view, d.steps),
        };
    },
    swarm_worker_started(view, d, now) {
        const id = textOrNull(d.stepId, CLIP.id) ?? textOrNull(d.workerId, CLIP.id);
        if (!id) return view;
        return upsertStep(view, id, s => ({
            ...s, status: 'running', round: d.round === undefined ? s.round : round(d.round),
            startedAt: num(d.startedAt) ?? now, tier: textOrNull(d.tier, 40) ?? s.tier,
            modelId: textOrNull(d.modelId, CLIP.label) ?? s.modelId,
        }));
    },
    swarm_worker_tool: applyWorkerTool,
    swarm_worker_completed(view, d) {
        const id = textOrNull(d.workerId, CLIP.id);
        if (!id) return view;
        return upsertStep(view, id, s => ({
            ...s,
            status: oneOf(d.status, ['done', 'failed', 'stopped'] as const) ?? 'done',
            durationMs: num(d.durationMs),
            findings: text(d.findings, CLIP.findings),
            error: oneOf(d.error, ['model_error', 'empty', 'stopped'] as const),
            toolCount: count(d.toolCount),
        }));
    },
    swarm_sources(view, d) {
        return {
            ...view,
            sources: { found: Math.max(view.sources.found, count(d.found)), read: Math.max(view.sources.read, count(d.read)) },
        };
    },
    swarm_review(view, d) {
        return { ...view, review: readReview(d) };
    },
    swarm_completed: applyCompleted,
};

function startView(d: Rec, now: number): ResearchView {
    return {
        ...emptyResearch(now),
        runId: text(d.runId, CLIP.id),
        startedAt: num(d.startedAt) ?? now,
        models: readModels(d.models),
    };
}

/** Applies one stream event; unknown events and junk data leave the view unchanged. */
export function applyResearchEvent(view: ResearchView | null, event: string, data: unknown, now: number): ResearchView | null {
    if (!isRec(data) || !(RESEARCH_EVENTS as readonly string[]).includes(event)) return view;
    const at = num(now) ?? 0;
    if (event === 'swarm_started') return startView(data, at);
    const reducer = REDUCERS[event as Exclude<ResearchEventName, 'swarm_started'>];
    return reducer(view ?? emptyResearch(at), data, at);
}

/** Closes a running view after a stop or an error, so no spinner stays behind. */
export function endResearchView(view: ResearchView | null, outcome: 'stopped' | 'failed', now: number): ResearchView | null {
    if (!view || view.state !== 'running') return view;
    const phaseEnd: ResearchPhaseStatus = outcome === 'failed' ? 'failed' : 'skipped';
    return {
        ...view,
        state: outcome,
        durationMs: Math.max(0, now - (view.liveStartedAt ?? view.startedAt)),
        error: outcome === 'failed' ? view.error ?? 'turn_error' : view.error,
        phases: view.phases.map(p => {
            if (p.status === 'active') return { ...p, status: phaseEnd };
            return p.status === 'pending' ? { ...p, status: 'skipped' } : p;
        }),
        steps: view.steps.map(s => (s.status === 'running' || s.status === 'pending' ? { ...s, status: outcome } : s)),
    };
}

/** Progress counts the steps, never the phases. */
export function researchProgress(view: ResearchView, now: number): ResearchProgress {
    const active = view.phases.find(p => p.status === 'active');
    const finished = view.steps.filter(s => s.status === 'done' || s.status === 'failed' || s.status === 'stopped');
    const elapsedMs = view.state === 'running'
        ? now - (view.liveStartedAt ?? view.startedAt)
        : view.durationMs ?? 0;
    return {
        phase: active ? active.id : null,
        stepsDone: finished.length,
        stepsTotal: view.steps.length,
        running: view.steps.filter(s => s.status === 'running').length,
        found: view.sources.found,
        read: view.sources.read,
        elapsedMs: Math.max(0, elapsedMs),
    };
}

const PHASE_HEADLINE: Record<ResearchPhaseId, ResearchHeadline> = {
    plan: 'planning', research: 'researching', review: 'reviewing', write: 'writing',
};

export function researchHeadline(view: ResearchView): ResearchHeadline {
    if (view.state === 'failed' || view.state === 'stopped') return view.state;
    if (view.mode === 'clarify') return 'clarify';
    if (view.mode === 'answer') return view.reason === 'no_sources' ? 'no_sources' : 'answer';
    if (view.state === 'done') return 'done';
    const active = view.phases.find(p => p.status === 'active') ?? view.phases.find(p => p.status === 'pending');
    return active ? PHASE_HEADLINE[active.id] : 'writing';
}

export function splitElapsed(ms: number): { m: number; s: number } {
    const total = Math.floor(Math.max(0, num(ms) ?? 0) / 1000);
    return { m: Math.floor(total / 60), s: total % 60 };
}

/** The research view of the message that carries run `runId`, newest first. */
export function findResearchMessage<M extends { swarm?: unknown }>(messages: readonly M[], runId: string): ResearchView | null {
    if (!runId) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const message = messages[i];
        if (!message || message.swarm == null) continue;
        const view = readResearchSnapshot(message.swarm);
        if (view && view.runId === runId) return view;
    }
    return null;
}
