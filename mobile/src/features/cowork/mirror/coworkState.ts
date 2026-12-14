// GENERATED from agent-hub/src/api/coworkState.ts by scripts/gen-shared-mirror.mjs — do not edit
// What state an assignment is in, as the one answer every screen asks: is a run of it on the go, are its steps being
// made, is it being tested, and what may its owner do with it. Pure; the server decides the facts
// (server/core/cowork/runState.mts, usecases/coworkPlanJob.mts).

import type { CoworkItem } from '@/features/cowork/model/webTypes';
import type { PlanJob, PlanState } from '@/features/cowork/model/webTypes';

type RunState = Pick<CoworkItem, 'lastStatus'> & Partial<Pick<CoworkItem, 'currentRunStartedAt' | 'running'>>;

/**
 * A run of it is on the go: its last status says so, or a run of it is still open. Between the two writes that close a
 * run only one of them does, and the run is over only when neither does.
 */
export const isRunning = (item: RunState | null | undefined): boolean => !!item && (item.lastStatus === 'running' || !!item.currentRunStartedAt || item.running === true);

/** Its steps are being made (and tested), or a change of them is being worked out. */
export const isMaking = (job: Pick<PlanJob, 'status'> | null | undefined): boolean => job?.status === 'running';

/** A test of exactly the steps on screen is running, whoever started it. */
export const isTesting = (plan: Pick<PlanState, 'tried'> | null | undefined): boolean => plan?.tried?.status === 'running' && plan.tried.current;

/** Something of its steps is on the go: they are read again until it is over. */
export const isPlanBusy = (plan: Pick<PlanState, 'job' | 'tried'> | null | undefined): boolean => isMaking(plan?.job) || isTesting(plan);

/** The steps on screen may be approved now: made from the saved instructions, nothing of them on the go, no test in the way. */
export function canApprove(plan: PlanState | null | undefined): boolean {
    if (!plan?.draft || plan.upToDate || plan.stale || isPlanBusy(plan)) return false;
    return plan.draft.findings.length === 0 && !plan.tried?.blocksApproval;
}

/** The test wizard only offers activation after a successful test of these exact steps. */
export function passedSetupTest(plan: PlanState): boolean {
    return canApprove(plan) && !!plan.draft?.fingerprint && !!plan.tried?.current && plan.tried.status === 'passed';
}

/** It starts on an event and no agent does the work: without its steps nothing would, so they cannot be taken off. */
export const needsItsSteps = (item: { triggerKind?: string | null; agentId?: string | null }): boolean => !!item.triggerKind && item.triggerKind !== 'schedule' && !item.agentId;

/** The last statuses of an assignment that ended by its owner's own choice: no failure, and no card. */
export const endedByOwner = (status: string | null | undefined): boolean => status === 'stopped';

/** The refusal's code, when the server gave one (every Cowork refusal does): what a screen acts on; its message is for people. */
export function refusalCode(error: unknown): string | null {
    const e = error as { code?: unknown; body?: { code?: unknown } | null } | null | undefined;
    const code = e?.code ?? e?.body?.code;
    return typeof code === 'string' ? code : null;
}
