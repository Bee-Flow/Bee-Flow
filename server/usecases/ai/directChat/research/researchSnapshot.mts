/**
 * The Investigate run as the person sees it: the snapshot kept on the assistant row as `swarm` (version 2) and the
 * `swarm_*` SSE events that build it live.
 *
 * The types are the shared contract with both clients (agent-hub/src/hooks/useChatEngine/research/researchModel.ts,
 * mirrored to mobile). The server declares them itself because it cannot import from agent-hub.
 *
 * The snapshot is kept tokenised (Privacy Shield placeholders as the model saw them); every event goes out through
 * `run.emit`, which restores the strings for display (researchRun.mts). The stored copy is restored on read
 * (stores/agent/tokenDisplay.js).
 */

export type ResearchPhaseId = 'plan' | 'research' | 'review' | 'write';
export type ResearchPhaseStatus = 'pending' | 'active' | 'done' | 'skipped' | 'failed';
export type ResearchMode = 'research' | 'answer' | 'clarify';
export type ResearchSourceKind = 'web' | 'internal' | 'files';
export type ResearchState = 'running' | 'done' | 'failed' | 'stopped';
export type ResearchStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'stopped';
export type ResearchActivityKind = 'search' | 'read' | 'internal' | 'file' | 'other';
export type ResearchLimit = 'time' | 'tokens';
export type ResearchStepError = 'model_error' | 'empty' | 'stopped';
export type ResearchDepth = 'lookup' | 'analysis';
export type ResearchComplexity = 'simple' | 'normal' | 'complex';

export interface ResearchActivity {
    callId: string; kind: ResearchActivityKind; toolName: string;
    label: string; status: 'start' | 'done' | 'error'; at: number;
}

export interface ResearchStep {
    id: string; round: 1 | 2; question: string; sources: ResearchSourceKind[];
    depth: ResearchDepth; tier: string | null; modelId: string | null;
    status: ResearchStepStatus; startedAt: number | null; durationMs: number | null;
    activity: ResearchActivity[]; findings: string; error: ResearchStepError | null; toolCount: number;
}

export interface ResearchPhase { id: ResearchPhaseId; status: ResearchPhaseStatus; startedAt: number | null; durationMs: number | null }
export interface ResearchCitations { links: number; matched: number; unmatched: string[] }
export interface ResearchReview { complete: boolean; added: number; conflicts: string[] }
export interface ResearchModelUse { tier: string; modelId: string }
export interface ResearchModels { planner: ResearchModelUse | null; reviewer: ResearchModelUse | null; writer: ResearchModelUse | null }

export interface ResearchSnapshot {
    version: 2; runId: string; state: ResearchState; mode: ResearchMode | null; reason: string | null;
    title: string; complexity: ResearchComplexity | null; phases: ResearchPhase[]; steps: ResearchStep[];
    sources: { found: number; read: number }; review: ResearchReview | null; citations: ResearchCitations | null;
    limitsHit: ResearchLimit[]; usage: { calls: number; inputTokens: number; outputTokens: number };
    models: ResearchModels; startedAt: number; durationMs: number | null; error: string | null;
}

/** A plan step as the planner and the gap check hand it over (researchPlan.mts). */
export interface PlanStepLike { id: string; round: 1 | 2; question: string; sources: ResearchSourceKind[]; depth: ResearchDepth }
export interface PlanLike { mode: ResearchMode; reason: string; title: string; complexity: ResearchComplexity; steps: PlanStepLike[] }
export interface StepResultLike {
    stepId: string; status: 'done' | 'failed' | 'stopped'; findings: string;
    error: ResearchStepError | null; toolCount: number; durationMs: number;
}

/** What these functions need of the run (researchRun.mts). */
export interface SnapshotRun {
    snapshot: ResearchSnapshot;
    startedAt: number;
    usage: { calls: number; inputTokens: number; outputTokens: number };
    emit(event: string, data: Record<string, unknown>): void;
}

export const RESEARCH_PHASES: readonly ResearchPhaseId[] = Object.freeze(['plan', 'research', 'review', 'write']);
export const ACTIVITY_MAX = 40;

export function emptySnapshot(runId: string, startedAt: number, planner: ResearchModelUse | null): ResearchSnapshot {
    return {
        version: 2, runId, state: 'running', mode: null, reason: null, title: '', complexity: null,
        phases: RESEARCH_PHASES.map((id) => ({ id, status: 'pending', startedAt: null, durationMs: null })),
        steps: [], sources: { found: 0, read: 0 }, review: null, citations: null, limitsHit: [],
        usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
        models: { planner, reviewer: null, writer: null },
        startedAt, durationMs: null, error: null,
    };
}

function phaseOf(run: SnapshotRun, id: ResearchPhaseId): ResearchPhase {
    const found = run.snapshot.phases.find((p) => p.id === id);
    if (found) return found;
    const added: ResearchPhase = { id, status: 'pending', startedAt: null, durationMs: null };
    run.snapshot.phases.push(added);
    return added;
}

/** A phase starts; the write phase also names the model that writes the answer. */
export function startPhase(run: SnapshotRun, id: ResearchPhaseId, model: ResearchModelUse | null = null, now: number = Date.now()): void {
    const phase = phaseOf(run, id);
    phase.status = 'active';
    phase.startedAt = now;
    const extra = id === 'write' && model ? { tier: model.tier, modelId: model.modelId } : {};
    run.emit('swarm_phase_started', { phaseId: id, startedAt: now, ...extra });
}

export function endPhase(run: SnapshotRun, id: ResearchPhaseId, status: 'done' | 'skipped' | 'failed', now: number = Date.now()): void {
    const phase = phaseOf(run, id);
    phase.status = status;
    phase.durationMs = phase.startedAt === null ? 0 : Math.max(0, now - phase.startedAt);
    run.emit('swarm_phase_completed', { phaseId: id, status, durationMs: phase.durationMs });
}

function newStep(s: PlanStepLike): ResearchStep {
    return {
        id: s.id, round: s.round, question: s.question, sources: [...s.sources], depth: s.depth,
        tier: null, modelId: null, status: 'pending', startedAt: null, durationMs: null,
        activity: [], findings: '', error: null, toolCount: 0,
    };
}

/** The plan, as a full replacement of the step list: a step already known keeps its state. */
export function setPlan(run: SnapshotRun, plan: PlanLike): void {
    const known = new Map(run.snapshot.steps.map((s) => [s.id, s]));
    run.snapshot.mode = plan.mode;
    run.snapshot.reason = plan.reason;
    run.snapshot.title = plan.title;
    run.snapshot.complexity = plan.complexity;
    run.snapshot.steps = plan.steps.map((s) => known.get(s.id) ?? newStep(s));
    run.emit('swarm_plan', {
        mode: plan.mode, reason: plan.reason, title: plan.title, complexity: plan.complexity,
        steps: plan.steps.map((s) => ({ id: s.id, round: s.round, question: s.question, sources: [...s.sources], depth: s.depth })),
    });
}

function stepOf(run: SnapshotRun, id: string): ResearchStep | null {
    return run.snapshot.steps.find((s) => s.id === id) ?? null;
}

export function stepStarted(run: SnapshotRun, step: PlanStepLike, model: ResearchModelUse | null, now: number = Date.now()): void {
    const s = stepOf(run, step.id);
    if (s) {
        s.status = 'running';
        s.startedAt = now;
        s.tier = model?.tier ?? null;
        s.modelId = model?.modelId ?? null;
    }
    run.emit('swarm_worker_started', {
        workerId: step.id, stepId: step.id, round: step.round, startedAt: now,
        tier: model?.tier ?? null, modelId: model?.modelId ?? null,
    });
}

/** One tool call of a researcher, upserted by its call id; the last ACTIVITY_MAX are kept. */
export function stepActivity(run: SnapshotRun, stepId: string, a: ResearchActivity): void {
    const s = stepOf(run, stepId);
    if (s) {
        const at = s.activity.findIndex((x) => x.callId === a.callId);
        if (at >= 0) s.activity[at] = { ...a };
        else s.activity.push({ ...a });
        if (s.activity.length > ACTIVITY_MAX) s.activity.splice(0, s.activity.length - ACTIVITY_MAX);
    }
    run.emit('swarm_worker_tool', { workerId: stepId, ...a });
}

export function stepFinished(run: SnapshotRun, r: StepResultLike): void {
    const s = stepOf(run, r.stepId);
    if (s) {
        s.status = r.status;
        s.durationMs = r.durationMs;
        s.findings = r.findings;
        s.error = r.error;
        s.toolCount = r.toolCount;
    }
    run.emit('swarm_worker_completed', {
        workerId: r.stepId, status: r.status, durationMs: r.durationMs, findings: r.findings, error: r.error, toolCount: r.toolCount,
    });
}

export function setReview(run: SnapshotRun, r: { complete: boolean; followUps: unknown[]; conflicts: string[] }): void {
    run.snapshot.review = { complete: r.complete, added: r.followUps.length, conflicts: [...r.conflicts] };
    run.emit('swarm_review', { ...run.snapshot.review, conflicts: [...r.conflicts] });
}

/** The source counters; sent only when they changed. */
export function setSources(run: SnapshotRun, counts: { found: number; read: number }): void {
    const now = run.snapshot.sources;
    if (now.found === counts.found && now.read === counts.read) return;
    run.snapshot.sources = { found: counts.found, read: counts.read };
    run.emit('swarm_sources', { ...run.snapshot.sources });
}

/** The end of the run: sent before `done` or the research error, with the whole snapshot. */
export function completeRun(run: SnapshotRun, state: 'done' | 'failed', extra: { citations?: ResearchCitations | null; error?: string | null; now?: number } = {}): void {
    const s = run.snapshot;
    s.state = state;
    s.durationMs = Math.max(0, (extra.now ?? Date.now()) - run.startedAt);
    s.usage = { ...run.usage };
    if (extra.citations !== undefined) s.citations = extra.citations;
    s.error = extra.error ?? null;
    run.emit('swarm_completed', {
        state, durationMs: s.durationMs, limitsHit: [...s.limitsHit], citations: s.citations, error: s.error,
        snapshot: structuredClone(s),
    });
}

/** Every string in a JSON-shaped value through `fn` (a copy; the input is untouched). */
export function mapStrings<T>(value: T, fn: (text: string) => string): T {
    if (typeof value === 'string') return fn(value) as T;
    if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as T;
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = mapStrings(v, fn);
        return out as T;
    }
    return value;
}

/** The snapshot with every display text (title, questions, findings, labels, conflicts, links) through `fn`. */
export function mapSnapshotText(s: ResearchSnapshot, fn: (text: string) => string): ResearchSnapshot {
    return mapStrings(s, fn);
}
