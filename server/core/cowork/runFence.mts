/**
 * A Cowork run and its run of the automation engine, which does the steps and asks before every one of them whether it was
 * cancelled: it ends with the Cowork run, and before that one is closed as interrupted (stores/coworkRunLive.mts).
 */

import { createRequire } from 'node:module';
import type { StaleRun } from '../../stores/coworkRunLive.mts';
import { RunStoppedError } from './runDeadline.mts';
import type { RunLease } from './runLease.mts';

const nodeRequire = createRequire(import.meta.url);

/** Cancel what could still act for a run. */
export async function cancelEngineRun(run: Pick<StaleRun, 'automationRunId'>): Promise<void> {
    if (!run.automationRunId) return;
    await (nodeRequire('../automationRunner/cancellation.js') as { requestCancel: (runId: string) => Promise<unknown> }).requestCancel(run.automationRunId);
}

/** What linking the run heard about its row (a store that says nothing says nothing). */
export type LinkAnswer = { ours: boolean; stop: boolean } | void;
interface Link { planId: string; automationRunId: string | null }

/** Ends the lease when the answer says so: a throw. */
export function hearLink(lease: RunLease, state: LinkAnswer): void {
    if (state) lease.heard(state);
}

/**
 * The engine's run exists now, and no step of it has started: from here on it ends with the run. A stop, or a close, that
 * came earlier is heard here and cancels it before its first step; so does a link that cannot be written, or
 * nobody could stop it.
 */
export async function followEngineRun(automationRunId: string | null, c: { runId: string | null; planId: string; store: { linkPlanRun: (runId: string | null, link: Link) => Promise<LinkAnswer> }; lease: RunLease; cancelRun: (id: string) => Promise<unknown> }): Promise<void> {
    if (automationRunId) c.lease.follow(() => c.cancelRun(automationRunId));
    try {
        hearLink(c.lease, await c.store.linkPlanRun(c.runId, { planId: c.planId, automationRunId }));
    } catch (e) {
        // Awaited, where the lease's own end is not: the engine's first step asks the row.
        if (automationRunId) await c.cancelRun(automationRunId);
        throw e;
    }
}

/**
 * A run that was stopped, or closed meanwhile, does not say how its engine run ended. One that reached a question before
 * it heard the stop (`waits`) does: the question waits for its owner, who decides there.
 */
export async function assertStillOurs(waits: boolean, lease: RunLease): Promise<void> {
    try {
        await lease.check();
    } catch (e) {
        if (!(waits && e instanceof RunStoppedError)) throw e;
    }
}
