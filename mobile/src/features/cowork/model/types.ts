/** Cowork shapes, from server/stores/coworkStore.js and routes/cowork.js. */

/** Mirrors `rowToSchedule` in server/stores/coworkStore.js. */
export interface CoworkSchedule {
    id: string;
    userId: string;
    title: string;
    prompt: string;
    repeatInterval: string | null;
    daysOfWeek: string[] | null;
    timeOfDay: string | null;
    nextRunAt: string | null;
    lastRunAt: string | null;
    lastResult: string | null;
    lastStatus: string | null;
    isActive: boolean;
    modelTier: string | null;
    runCount: number;
    timezone: string | null;
    agentId: string | null;
    conversationId: string | null;
    createdAt: string | null;
    /** Why it is off (server stores/coworkClock.mts InactiveReason); null while it is on, and for one that never said. */
    inactiveReason: InactiveReason | null;
    /** What starts it: 'schedule' (the clock), or an event ('app_event', 'file', ...). */
    triggerKind: string;
    /** What an event start listens for ({ provider, event }); null for a task on the clock. */
    trigger: CoworkTrigger | null;
    /** The approved steps a run follows; null while none is approved. */
    planId: string | null;
    /** The automation its steps are made from; null without steps. */
    planAutomationId: string | null;
    /** Runs that asked for review and wait for the owner (0 from an older server). */
    openReviewCount: number;
    /** The open run's start; null when nothing runs. */
    currentRunStartedAt: string | null;
    /** A run of it is on the go (the server's one answer, server core/cowork/runState.mts). */
    running: boolean;
    /** What it may spend on AI in a month, in euros; null: no limit. */
    monthlyBudget: number | null;
    /** Where its set-up stands: it waits for its steps ('wanted'), making them failed, or the AI works it out ('ai'). */
    setup: CoworkSetupView | null;
    independence?: string | null;
    /** The last making of its steps (server usecases/coworkPlanJob.mts); null when there was none. */
    planJob: CoworkPlanJob | null;
}

export interface CoworkTrigger {
    provider: string | null;
    event: string | null;
}

/** Why an item is off (cowork_schedules.inactive_reason, server stores/coworkClock.mts INACTIVE_REASONS). */
export const INACTIVE_REASONS = ['owner', 'ended', 'review', 'choose_time', 'budget', 'sign_in'] as const;
export type InactiveReason = (typeof INACTIVE_REASONS)[number];

/** A task's set-up as the phone reads it (server stores/coworkSetup.mts setupViewOf). */
export interface CoworkSetupView {
    steps: 'wanted' | 'failed' | 'ai' | null;
    sendsTo: { me: boolean; others: string[] } | null;
    askFirst: boolean | null;
    canUndo: boolean;
}

/** The making of an item's steps, as far as its status needs it. */
export interface CoworkPlanJob {
    kind: 'make' | 'change';
    status: 'running' | 'done' | 'failed' | 'stopped';
    phase: string | null;
}

/** One entry of a schedule's history — `rowToRun` in coworkStore.js. */
export interface CoworkRun {
    id?: string;
    status?: string;
    result?: string | null;
    error?: string | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    createdAt?: string | null;
    /** What the run asked its owner, and how it was handled; null for a run that asked nothing. */
    review?: CoworkReview | null;
    /** How it ended in its owner's words (the step and the cause); the raw error stays in `error`. */
    plain?: string | null;
    /** true: something came out; false: done, nothing to report; null/absent: not measured. */
    producedOutput?: boolean | null;
    /** A run can write a report even when there was nothing to do. */
    outcome?: { kind: string } | null;
    /** The approved steps this run followed; null for a prompt or agent run. */
    planId?: string | null;
}

/** `reviewOf` in server/stores/coworkRows.js: the question a run stopped at. */
export interface CoworkReview {
    reason: string | null;
    question: string | null;
    summary: string | null;
    /** answered, done_myself or not_needed once the owner handled it; null while it waits. */
    resolution: string | null;
}

/** How the owner handles a run (POST /api/cowork/:id/runs/:runId/review): the three answers to a waiting review, or `dismiss` to put a failed run aside. */
export type ReviewAction = 'answer' | 'done_myself' | 'not_needed' | 'dismiss';

export type SharedRole = 'viewer' | 'approver';

/** One entry of GET /api/cowork/shared: someone else's Cowork work that is shared with the caller. */
export interface SharedItem {
    id: string;
    ownerId: string;
    ownerName: string;
    title: string;
    role: SharedRole;
    lastStatus: string | null;
    lastRunAt: string | null;
    isActive: boolean;
}

/** GET /api/cowork/shared/:id (`sharedItemOf` in server/usecases/coworkShares.mts): read only. */
export interface SharedView {
    role: SharedRole | 'owner';
    item: {
        id: string;
        title: string;
        prompt: string;
        repeatInterval: string | null;
        nextRunAt: string | null;
        lastStatus: string | null;
        isActive: boolean;
        triggerKind: string;
    };
    runs: SharedRun[];
}

export interface SharedRun {
    id: string;
    status: string | null;
    startedAt: string | null;
    result: string | null;
    durationMs: number | null;
}

/** GET /api/cowork/:id/runs/:runId/receipt (`ReceiptLine` in server/usecases/coworkReceipts.mts). */
export interface CoworkReceipt {
    seq: number;
    runId: string;
    at: string | null;
    signed: boolean;
}

/**
 * What the AI composer returns from a plain-language brief. Note what is NOT
 * here: `nextRunAt`. The composer is read-only and returns a shape, not a
 * schedule — turning "every Monday morning" into an instant is the client's
 * job (see schedule.ts), and POST /api/cowork 400s without it.
 */
export interface ComposedCowork {
    composed?: boolean;
    firstRunDate?: string;
    oneOff?: string;
    startsOn?: string;
    missingTarget?: string;
    clarification?: { question: string } | null;
    title?: string;
    prompt?: string;
    repeatInterval?: string | null;
    daysOfWeek?: string[] | null;
    timeOfDay?: string | null;
    runOnce?: boolean;
    agentId?: string | null;
    /** The part of the sentence that asks for the result to be sent, and to whom ("me" and addresses). */
    delivery?: { quote: string; to: string[] } | null;
}

/**
 * One entry of "Waiting for you" (GET /api/cowork/needs-you, server/usecases/coworkNeedsYou.mts): something of the
 * owner's own Cowork work that waits for them. `kind` is decision, review, sign_in or plan; `plan` says where a plan
 * stands (first, changed, blocked, gone).
 */
export interface CoworkNeed {
    kind: string;
    itemId: string;
    title: string;
    plan: string | null;
    /** A repair, or a change its owner asked for (`owner_request`). */
    repair?: { proposalId?: string | null; reasonCode?: string | null; stepTitle?: string | null } | null;
    /** A review or a decision: the run it is about. */
    runId?: string | null;
    /** A review: the agent's reason; steps that cannot run: the server's sentence. */
    reason?: string | null;
    /** A decision: the approval to decide, and who decides it when that is someone else (then the owner only waits). */
    approvalId?: string | null;
    decidedBy?: string | null;
    /** A sign-in: the item can be resumed without signing in again, and the apps to sign in to. */
    connection?: { canResume: boolean; providers: string[] } | null;
    /** A plan: how its try-out went, whether its steps are older than the instructions, whether Cowork can fix its wiring. */
    tried?: string | null;
    stale?: boolean;
    fixable?: boolean;
}
