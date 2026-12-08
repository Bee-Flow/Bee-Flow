/**
 * A task's fixed steps as GET /api/cowork/:id/plan answers it (server usecases/coworkPlan.mts), the parts the phone
 * reads. The web's `api/coworkPlan.types.ts`.
 */

export type PlanEffect = 'reads' | 'writes' | 'sends';
export type PlanStepKind = 'fixed' | 'ai' | 'ask' | 'deliver';

export interface PlanStep {
    id: string;
    type: string;
    kind: PlanStepKind;
    title: string;
    effect: PlanEffect;
    app: string | null;
    scriptNumber?: number;
    /** 0 at the top level, 1 inside a loop. */
    depth: number;
    /** It only reshapes or guards data between the steps that do the work. */
    helper: boolean;
}

export interface PlanGrant {
    app: string;
    effect: PlanEffect;
}

export interface PlanPermissions {
    grants: PlanGrant[];
    /** Who a result or a message can reach. */
    sends: 'none' | 'owner' | 'others';
}

export interface PlanFinding {
    code: string;
    stepId: string | null;
    message: string;
}

export interface PlanDraft {
    steps: PlanStep[];
    /** The ids of `steps` in the order they run; empty from an older server. */
    runOrder: string[];
    permissions: PlanPermissions;
    findings: PlanFinding[];
    fingerprint: string;
    /** Who each step that sends reaches, by step id: 'owner', addresses, or '*'. */
    recipients: Record<string, string>;
}

export interface PlanTrySummary {
    reads: { title: string; items: number | null }[];
    ai: number;
}

/** One thing Cowork changed in a plan's wiring (step titles). */
export interface PlanWiringNote {
    kind: 'waits' | 'reads';
    step: string;
    other: string;
}

export interface PlanTried {
    status: 'running' | 'passed' | 'failed' | 'untried';
    tryId: string | null;
    /** It tried exactly the steps on screen. */
    current: boolean;
    /** Cowork made the steps: a passing test of them comes before Approve. */
    required: boolean;
    /** Approve waits for a test that passes. */
    blocksApproval: boolean;
    summary: PlanTrySummary | null;
    problems: string[];
    rounds: number;
    /** What Cowork fixed in the wiring of exactly this plan before it tried it; absent from an older server. */
    wiringFixed?: PlanWiringNote[];
}

export interface PlanStepChange {
    id: string;
    change: 'added' | 'changed' | 'removed';
}

/** The making of the steps (server usecases/coworkPlanJob.mts), as far as the phone shows it. */
export interface PlanJobView {
    kind: 'make' | 'change';
    status: 'running' | 'done' | 'failed' | 'stopped';
    phase: string | null;
    error: string | null;
    /** What Bee said about the steps it made: what they do, and what of the instructions they leave out. */
    summary: string | null;
    /** Made from other instructions than the ones saved now. */
    stale: boolean;
}

export interface PlanState {
    /** The automation the steps are made from; null without steps. */
    automationId: string | null;
    /** Null when no automation is named, or it is gone. */
    draft: PlanDraft | null;
    /** The steps a run follows; null while none were approved. */
    approved: { fingerprint: string; approvedAt: string | null; permissions: PlanPermissions } | null;
    /** The steps on screen are exactly the approved ones. */
    upToDate: boolean;
    /** Not approved, it cannot run because of its wiring, and Cowork can fix that by itself. */
    wiringFixable?: boolean;
    stepChanges: PlanStepChange[];
    tried: PlanTried | null;
    /** The steps were made from other instructions than the ones saved now: make them again. */
    stale: boolean;
    job: PlanJobView | null;
    /** While tested steps wait for their approval: what that test produced, what its owner would have received. */
    triedResult: { stepId: string; title: string | null; text: string } | null;
    /** Only in the answer to an approval: the task is on, still paused by its owner, or waits for a time. */
    activation: 'on' | 'paused' | 'choose_time' | null;
}

/** One step of a test (server usecases/coworkPlanTry.mts). */
export interface PlanTryStep {
    id: string;
    title: string;
    kind: PlanStepKind;
    effect: PlanEffect;
    /** 'pending' until the test reaches it, then how it went; 'not_reached' when it ended before it. */
    status: string;
    /** It would change or send something, so the test held it back. */
    held: boolean;
    error: string | null;
    /** What it read, or what a held step would have written or sent. */
    preview: string | null;
}

/** A test so far: nothing in it was changed or sent. */
export interface PlanTryState {
    tryId: string;
    status: string;
    done: boolean;
    error: string | null;
    steps: PlanTryStep[];
}
