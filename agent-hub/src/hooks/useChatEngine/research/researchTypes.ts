/**
 * Types of the Investigate tier: the `swarm_*` stream events, the v2 snapshot
 * stored as `swarm` on an assistant row, and the client view built from them.
 *
 * Types only and no imports: copied byte for byte to
 * mobile/src/shared/stream/mirror/ together with researchModel.ts.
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
    callId: string;
    kind: ResearchActivityKind;
    toolName: string;
    label: string;
    status: 'start' | 'done' | 'error';
    at: number;
}

export interface ResearchStep {
    id: string;
    round: 1 | 2;
    question: string;
    sources: ResearchSourceKind[];
    status: ResearchStepStatus;
    startedAt: number | null;
    durationMs: number | null;
    activity: ResearchActivity[];
    findings: string;
    error: ResearchStepError | null;
    toolCount: number;
    depth: ResearchDepth;
    tier: string | null;
    modelId: string | null;
}

export interface ResearchPhase {
    id: ResearchPhaseId;
    status: ResearchPhaseStatus;
    startedAt: number | null;
    durationMs: number | null;
}

export interface ResearchCitations { links: number; matched: number; unmatched: string[] }
export interface ResearchReview { complete: boolean; added: number; conflicts: string[] }
export interface ResearchModelUse { tier: string; modelId: string }
export interface ResearchModels {
    planner: ResearchModelUse | null;
    reviewer: ResearchModelUse | null;
    writer: ResearchModelUse | null;
}

/** Persisted on the assistant row as `swarm`. */
export interface ResearchSnapshot {
    version: 2;
    runId: string;
    state: ResearchState;
    mode: ResearchMode | null;
    reason: string | null;
    title: string;
    phases: ResearchPhase[];
    steps: ResearchStep[];
    sources: { found: number; read: number };
    review: ResearchReview | null;
    citations: ResearchCitations | null;
    limitsHit: ResearchLimit[];
    usage: { calls: number; inputTokens: number; outputTokens: number };
    complexity: ResearchComplexity | null;
    models: ResearchModels;
    startedAt: number;
    durationMs: number | null;
    error: string | null;
}

/** Client view: a snapshot plus client-only fields. */
export interface ResearchView extends ResearchSnapshot {
    /** True when read from a v1 snapshot. */
    legacy: boolean;
    /** Client clock at swarm_started; the elapsed time uses it while running. */
    liveStartedAt: number | null;
}

export interface ResearchProgress {
    phase: ResearchPhaseId | null;
    stepsDone: number;
    stepsTotal: number;
    running: number;
    found: number;
    read: number;
    elapsedMs: number;
}

export type ResearchHeadline = 'planning' | 'researching' | 'reviewing' | 'writing' | 'done'
    | 'failed' | 'stopped' | 'answer' | 'clarify' | 'no_sources';

export type ResearchEventName =
    | 'swarm_started' | 'swarm_phase_started' | 'swarm_phase_completed' | 'swarm_plan'
    | 'swarm_worker_started' | 'swarm_worker_tool' | 'swarm_worker_completed'
    | 'swarm_sources' | 'swarm_review' | 'swarm_completed';

export interface SwarmStartedEvent {
    version: 2; runId: string; startedAt: number; phases: ResearchPhaseId[]; models: ResearchModels;
}
export interface SwarmPhaseStartedEvent { phaseId: ResearchPhaseId; startedAt: number; tier?: string; modelId?: string }
export interface SwarmPhaseCompletedEvent { phaseId: ResearchPhaseId; status: 'done' | 'skipped' | 'failed'; durationMs: number }
export interface SwarmPlanEvent {
    mode: ResearchMode; reason: string; title: string; complexity: ResearchComplexity;
    steps: Array<{ id: string; round: 1 | 2; question: string; sources: ResearchSourceKind[]; depth: ResearchDepth }>;
}
export interface SwarmWorkerStartedEvent {
    workerId: string; stepId: string; round: 1 | 2; startedAt: number; tier: string; modelId: string;
}
export interface SwarmWorkerToolEvent {
    workerId: string; callId: string; kind: ResearchActivityKind; toolName: string;
    label: string; status: 'start' | 'done' | 'error'; at: number;
}
export interface SwarmWorkerCompletedEvent {
    workerId: string; status: 'done' | 'failed' | 'stopped'; durationMs: number;
    findings: string; error: ResearchStepError | null; toolCount: number;
}
export interface SwarmSourcesEvent { found: number; read: number }
export interface SwarmReviewEvent { complete: boolean; added: number; conflicts: string[] }
export interface SwarmCompletedEvent {
    state: 'done' | 'failed'; durationMs: number; limitsHit: ResearchLimit[];
    citations: ResearchCitations | null; error: string | null; snapshot: ResearchSnapshot;
}
