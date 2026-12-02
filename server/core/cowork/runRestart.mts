/**
 * May a run of the clock that was cut off (its server stopped) start again by itself?
 *
 * Cowork never does a second time what a run may already have done (stores/coworkRunLive.mts): the moment of a run
 * that was cut off is over. This names the runs for which that worry does not arise, because they are known to have
 * changed and sent nothing:
 *
 *   - a run of the item's approved plan that had no run of the automation engine yet. The engine does the steps, and
 *     its run is on the row before its first step starts (./runFence.mts followEngineRun), so without one no step ran;
 *   - a run of a plan in which every step only reads (./plan/planView.mts): whatever it did, it left nothing behind.
 *     Such a plan gets no questions either (./plan/planIndependence.mts asks about steps that change or send).
 *
 * Never a run without a plan (a prompt or an agent may have used any tool), never a run its owner or an event started,
 * and once per moment: a second cut-off of the same moment ends it, so a run that takes its server down cannot do so
 * forever. A moment that is run again costs its reading and its AI steps once more, and nothing else.
 */

import type { StaleRun } from '../../stores/coworkRunLive.mts';
import type { RestartFacts } from '../../stores/coworkRunRestart.mts';
import { coworkRunRestart } from '../../stores/coworkRunRestart.mts';
import { toolLookups } from './plan/planLookups.mts';
import type { Definition, ToolLookups } from './plan/planTypes.mts';
import { planViewOf } from './plan/planView.mts';

export interface RestartDeps {
    factsOf: (runId: string) => Promise<RestartFacts | null>;
    lookups: ToolLookups;
}

const isDefinition = (v: unknown): v is Definition => v !== null && typeof v === 'object' && Array.isArray((v as { steps?: unknown }).steps);

/** Every step of the plan only reads. A plan that cannot be read, or has no steps, is not such a plan. */
export function onlyReads(definition: unknown, lookups: ToolLookups): boolean {
    if (!isDefinition(definition)) return false;
    const { steps } = planViewOf(definition, lookups);
    return steps.length > 0 && steps.every((s) => s.effect === 'reads');
}

/** The answer for one run that is about to be closed as interrupted. */
export async function startsAgain(run: StaleRun, deps: Partial<RestartDeps> = {}): Promise<boolean> {
    if (run.triggerKind !== 'schedule' || !run.planId) return false;
    const facts = await (deps.factsOf ?? ((id: string) => coworkRunRestart().restartFactsOf(id)))(run.id);
    if (!facts || facts.cutOffBefore > 0) return false;
    return !run.automationRunId || onlyReads(facts.definition, deps.lookups ?? toolLookups());
}
