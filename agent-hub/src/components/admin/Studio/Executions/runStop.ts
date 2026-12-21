/**
 * Which runs the Studio run log offers to stop, and what the button says.
 *
 * A queued or running run can be stopped. Pauses can be closed directly,
 * except the legacy first-run confirmation which uses Approve / Reject.
 */
import { savedWaitTarget, WAITING_RUN_STATUSES } from '@/components/automation/Builder/runs/runPhase';
import type useAutomationApi from '@/hooks/useAutomationApi';
import type { RunLogRow } from './runLogSentence';

export interface StoppableRun {
    status?: string | null;
    isTest?: boolean;
    mode?: string | null;
    /** How the run runs (GET /runs/:id); list rows and legacy rows have none. */
    profile?: { kind?: string | null } | null;
}

export function isRunningRun(run: StoppableRun | null | undefined): boolean {
    return run?.status === 'running' || run?.status === 'queued';
}

/** Waiting without executing, with a pause that can be stopped. */
export function isWaitingRun(run: StoppableRun | null | undefined): boolean {
    return run?.status !== 'awaiting_confirm' && WAITING_RUN_STATUSES.includes(run?.status || '');
}

export function stopDisplayedRun(api: Pick<ReturnType<typeof useAutomationApi>, 'cancelRun'>, run: RunLogRow) {
    const id = run.journeyRunId || run.id;
    const target = savedWaitTarget(run);
    return target ? api.cancelRun(id, target) : api.cancelRun(id);
}

/** A test or a dry run. The server's profile decides when the row carries one. */
export function isTestLikeRun(run: StoppableRun | null | undefined): boolean {
    if (!run) return false;
    if (run.profile?.kind) return run.profile.kind !== 'production';
    return !!run.isTest || run.mode === 'dry_run';
}

/** Stopping this run discards a test that is waiting. */
export function stopDiscards(run: StoppableRun | null | undefined): boolean {
    return isWaitingRun(run) && isTestLikeRun(run);
}
