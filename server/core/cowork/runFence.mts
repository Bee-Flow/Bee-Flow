/**
 * What could still act for a Cowork run that is about to be closed as interrupted (stores/coworkRunLive.mts): its run of
 * the automation engine, which asks before every step whether it was cancelled.
 */

import { createRequire } from 'node:module';
import type { StaleRun } from '../../stores/coworkRunLive.mts';

const nodeRequire = createRequire(import.meta.url);

export async function cancelEngineRun(run: Pick<StaleRun, 'automationRunId'>): Promise<void> {
    if (!run.automationRunId) return;
    await (nodeRequire('../automationRunner/cancellation.js') as { requestCancel: (runId: string) => Promise<unknown> }).requestCancel(run.automationRunId);
}
