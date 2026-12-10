/**
 * Reading an Investigate snapshot: the strict v2 reader (every string clipped, every number finite, the four phases
 * always present and in order), the old v1 shape mapped to a legacy view, and the small readers the event rules
 * share. No imports but its siblings: mirrored to the phone with researchModel.ts.
 */

import type {
    ResearchActivity, ResearchCitations, ResearchModelUse, ResearchModels, ResearchPhase, ResearchPhaseId,
    ResearchPhaseStatus, ResearchReview, ResearchStep, ResearchStepStatus, ResearchView,
} from './researchTypes';

export const RESEARCH_PHASES: readonly ResearchPhaseId[] = ['plan', 'research', 'review', 'write'];
export const RESEARCH_ACTIVITY_MAX = 40;

export const MAX_STEPS = 40;
export const CLIP = { question: 600, findings: 20000, label: 200, title: 200, id: 80 } as const;
const STEP_STATUSES: readonly ResearchStepStatus[] = ['pending', 'running', 'done', 'failed', 'stopped'];
const PHASE_STATUSES: readonly ResearchPhaseStatus[] = ['pending', 'active', 'done', 'skipped', 'failed'];

export type Rec = Record<string, unknown>;

export function isRec(v: unknown): v is Rec {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}
export function num(v: unknown): number | null {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
export function count(v: unknown): number {
    const n = num(v);
    return n !== null && n > 0 ? Math.floor(n) : 0;
}
export function text(v: unknown, max: number): string {
    return typeof v === 'string' ? v.slice(0, max) : '';
}
export function textOrNull(v: unknown, max: number): string | null {
    return typeof v === 'string' && v !== '' ? v.slice(0, max) : null;
}
export function oneOf<T extends string>(v: unknown, list: readonly T[]): T | null {
    return typeof v === 'string' && (list as readonly string[]).includes(v) ? v as T : null;
}
export function listOf<T extends string>(v: unknown, list: readonly T[]): T[] {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const item of v) {
        const ok = oneOf(item, list);
        if (ok && !out.includes(ok)) out.push(ok);
    }
    return out;
}
function texts(v: unknown, max: number, cap: number): string[] {
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, cap).map(s => s.slice(0, max)) : [];
}
export function round(v: unknown): 1 | 2 {
    return v === 2 ? 2 : 1;
}

export function readModelUse(v: unknown): ResearchModelUse | null {
    if (!isRec(v)) return null;
    const tier = textOrNull(v.tier, 40);
    const modelId = textOrNull(v.modelId, CLIP.label);
    return tier && modelId ? { tier, modelId } : null;
}
export function readModels(v: unknown): ResearchModels {
    const r = isRec(v) ? v : {};
    return { planner: readModelUse(r.planner), reviewer: readModelUse(r.reviewer), writer: readModelUse(r.writer) };
}
export function readReview(v: unknown): ResearchReview | null {
    if (!isRec(v)) return null;
    return { complete: v.complete === true, added: count(v.added), conflicts: texts(v.conflicts, CLIP.question, 6) };
}
export function readCitations(v: unknown): ResearchCitations | null {
    if (!isRec(v)) return null;
    return { links: count(v.links), matched: count(v.matched), unmatched: texts(v.unmatched, CLIP.question, 10) };
}
export function readActivity(v: unknown): ResearchActivity | null {
    if (!isRec(v)) return null;
    const callId = textOrNull(v.callId, CLIP.id);
    if (!callId) return null;
    return {
        callId,
        kind: oneOf(v.kind, ['search', 'read', 'internal', 'file', 'other'] as const) ?? 'other',
        toolName: text(v.toolName, CLIP.label),
        label: text(v.label, CLIP.label),
        status: oneOf(v.status, ['start', 'done', 'error'] as const) ?? 'start',
        at: num(v.at) ?? 0,
    };
}

export function newStep(id: string): ResearchStep {
    return {
        id, round: 1, question: '', sources: [], status: 'pending', startedAt: null, durationMs: null,
        activity: [], findings: '', error: null, toolCount: 0, depth: 'lookup', tier: null, modelId: null,
    };
}
export function readStep(v: unknown): ResearchStep | null {
    if (!isRec(v)) return null;
    const id = textOrNull(v.id, CLIP.id);
    if (!id) return null;
    const activity = Array.isArray(v.activity)
        ? v.activity.map(readActivity).filter((a): a is ResearchActivity => a !== null).slice(-RESEARCH_ACTIVITY_MAX)
        : [];
    return {
        id,
        round: round(v.round),
        question: text(v.question, CLIP.question),
        sources: listOf(v.sources, ['web', 'internal', 'files'] as const),
        status: oneOf(v.status, STEP_STATUSES) ?? 'pending',
        startedAt: num(v.startedAt),
        durationMs: num(v.durationMs),
        activity,
        findings: text(v.findings, CLIP.findings),
        error: oneOf(v.error, ['model_error', 'empty', 'stopped'] as const),
        toolCount: count(v.toolCount),
        depth: oneOf(v.depth, ['lookup', 'analysis'] as const) ?? 'lookup',
        tier: textOrNull(v.tier, 40),
        modelId: textOrNull(v.modelId, CLIP.label),
    };
}
function readSteps(v: unknown): ResearchStep[] {
    if (!Array.isArray(v)) return [];
    const out: ResearchStep[] = [];
    for (const raw of v) {
        const step = readStep(raw);
        if (step && !out.some(s => s.id === step.id)) out.push(step);
    }
    return out.slice(0, MAX_STEPS);
}
function readPhases(v: unknown): ResearchPhase[] {
    const list = Array.isArray(v) ? v.filter(isRec) : [];
    return RESEARCH_PHASES.map(id => {
        const p = list.find(item => item.id === id);
        return {
            id,
            status: (p && oneOf(p.status, PHASE_STATUSES)) ?? 'pending',
            startedAt: p ? num(p.startedAt) : null,
            durationMs: p ? num(p.durationMs) : null,
        };
    });
}

export function emptyResearch(now: number): ResearchView {
    return {
        version: 2, runId: '', state: 'running', mode: null, reason: null, title: '',
        phases: RESEARCH_PHASES.map(id => ({ id, status: 'pending', startedAt: null, durationMs: null })),
        steps: [], sources: { found: 0, read: 0 }, review: null, citations: null, limitsHit: [],
        usage: { calls: 0, inputTokens: 0, outputTokens: 0 }, complexity: null,
        models: { planner: null, reviewer: null, writer: null },
        startedAt: now, durationMs: null, error: null, legacy: false, liveStartedAt: now,
    };
}

function readV2(r: Rec): ResearchView {
    const usage = isRec(r.usage) ? r.usage : {};
    const sources = isRec(r.sources) ? r.sources : {};
    return {
        version: 2,
        runId: text(r.runId, CLIP.id),
        state: oneOf(r.state, ['running', 'done', 'failed', 'stopped'] as const) ?? 'done',
        mode: oneOf(r.mode, ['research', 'answer', 'clarify'] as const),
        reason: textOrNull(r.reason, CLIP.label),
        title: text(r.title, CLIP.title),
        phases: readPhases(r.phases),
        steps: readSteps(r.steps),
        sources: { found: count(sources.found), read: count(sources.read) },
        review: readReview(r.review),
        citations: readCitations(r.citations),
        limitsHit: listOf(r.limitsHit, ['time', 'tokens'] as const),
        usage: { calls: count(usage.calls), inputTokens: count(usage.inputTokens), outputTokens: count(usage.outputTokens) },
        complexity: oneOf(r.complexity, ['simple', 'normal', 'complex'] as const),
        models: readModels(r.models),
        startedAt: num(r.startedAt) ?? 0,
        durationMs: num(r.durationMs),
        error: textOrNull(r.error, CLIP.label),
        legacy: r.legacy === true,
        liveStartedAt: num(r.liveStartedAt),
    };
}

function readV1Worker(w: Rec, index: number): ResearchStep {
    return {
        ...newStep(textOrNull(w.workerId, CLIP.id) ?? `w${index + 1}`),
        question: text(w.name, CLIP.question),
        findings: text(w.content, CLIP.findings),
        status: w.status === 'failed' ? 'failed' : 'done',
        durationMs: num(w.durationMs),
        startedAt: num(w.startedAt),
        modelId: textOrNull(w.modelId, CLIP.label),
    };
}

function readV1(r: Rec): ResearchView {
    const workers = Array.isArray(r.workers) ? r.workers : isRec(r.workers) ? Object.values(r.workers) : [];
    const steps = workers.filter(isRec).filter(w => w.role !== 'writer').map(readV1Worker).slice(0, MAX_STEPS);
    const startedAt = num(r.startedAt) ?? 0;
    return {
        ...emptyResearch(startedAt),
        state: 'done', mode: 'research', legacy: true, liveStartedAt: null,
        phases: RESEARCH_PHASES.map(id => ({
            id, status: id === 'research' || id === 'write' ? 'done' : 'skipped', startedAt: null, durationMs: null,
        })),
        steps,
        durationMs: num(r.durationMs),
    };
}

/** Reads a stored or live value: v2 strictly (idempotent on a ResearchView), v1 as legacy, anything else as null. */
export function readResearchSnapshot(raw: unknown): ResearchView | null {
    if (!isRec(raw)) return null;
    if (raw.version === 2) return readV2(raw);
    if (raw.version === undefined && (isRec(raw.workers) || Array.isArray(raw.workers) || isRec(raw.phaseStates))) {
        return readV1(raw);
    }
    return null;
}
