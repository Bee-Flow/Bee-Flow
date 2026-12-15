import type { RunIdentity } from '../flow/useFailedRunBanner';
import type { RunPause, WaitingOn } from '../flow/runPause';
import { runPhase, type RunPhaseInput } from '../runs/runPhase';

/** The part of the builder's run row the banner reads (`state.dryRun`, as GET /runs/:id answers it). */
export interface IdentifiableRun extends RunPhaseInput {
    id?: string;
    startedAt?: string | number | null;
    finishedAt?: string | number | null;
    durationMs?: number | null;
    cancelRequested?: boolean | null;
    canAct?: boolean | null;
    outcome?: unknown;
    canStart?: boolean | null;
    /** A test of a version the working copy has moved past (server: pausedRunFacts.versionBehind). */
    versionBehind?: unknown;
    /** May the reader decide the approval it waits on (pausedRunFacts.pendingApprovalFor). */
    canDecide?: unknown;
    waitingOn?: unknown;
}

/** What the canvas can do about a waiting run (BuildCanvas wires them). */
export type RunPauseActions = Pick<RunPause, 'onReview' | 'onStop' | 'onRestart' | 'pendingAction'>;

function waitingOnOf(v: unknown): WaitingOn | null {
    if (!v || typeof v !== 'object') return null;
    const w = v as { stageName?: unknown; seatCount?: unknown };
    return {
        stageName: typeof w.stageName === 'string' && w.stageName ? w.stageName : null,
        seatCount: typeof w.seatCount === 'number' && Number.isFinite(w.seatCount) ? w.seatCount : 0,
    };
}

function timestamp(value: string | number | null | undefined) {
    if (value == null) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function incompleteResult(run: IdentifiableRun | null | undefined) {
    const result = run?.outcome;
    return !!result && typeof result === 'object' && 'code' in result && result.code === 'partial';
}

function currentPhase(run: IdentifiableRun | null | undefined, phase: RunIdentity['phase']) {
    return run?.status ? phase : undefined;
}

function runTimes(run: IdentifiableRun | null | undefined) {
    const startedAt = timestamp(run?.startedAt);
    const duration = run?.durationMs;
    const finishedAt = timestamp(run?.finishedAt)
        ?? (startedAt && typeof duration === 'number' && duration >= 0 ? timestamp(Date.parse(startedAt) + duration) : null);
    return { startedAt, finishedAt };
}

/**
 * Which run the canvas banner is about. `state.dryRun` holds the run the
 * builder follows (useFollowedRun: one started here, or my newest after a
 * reload), so the kind comes from the row the way runPhase reads it: its run
 * profile, else mode and isTest. The stub written when a test starts carries
 * none of them yet and is, by construction, a test.
 */
export function runIdentityOf(run: IdentifiableRun | null | undefined, onOpen: ((runId: string) => void) | null, actions: RunPauseActions | null = null): RunIdentity {
    const known = run?.profile?.kind != null || run?.mode != null || run?.isTest != null;
    const isTest = !known || runPhase(run).isTest;
    const phase = runPhase(run);
    const incomplete = incompleteResult(run);
    return {
        kind: isTest ? 'test' : 'run', id: run?.id || null, ...runTimes(run),
        ...(incomplete ? { incomplete: true } : {}),
        dryFinished: phase.isDry && phase.phase === 'done', phase: currentPhase(run, phase.phase),
        cancelRequested: run?.cancelRequested === true, onOpen, pause: pauseOf(run, isTest, actions),
    };
}

/** The run's own facts about a wait (GET /runs/:id), with the canvas's actions. */
function pauseOf(run: IdentifiableRun | null | undefined, isTest: boolean, actions: RunPauseActions | null): RunPause {
    return {
        isTest,
        isDry: runPhase(run).isDry,
        canDecide: typeof run?.canDecide === 'boolean' ? run.canDecide : null,
        waitingOn: waitingOnOf(run?.waitingOn),
        versionBehind: run?.versionBehind === true,
        ...(actions || {}),
        ...(run?.canStart === false ? { onRestart: null } : {}),
        ...(run?.canAct === false ? { onStop: null, onRestart: null } : {}),
    };
}
