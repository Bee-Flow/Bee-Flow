/**
 * Which settled steps of a dry run only PRETENDED to send or write. The rules
 * and the words are the web builder's own (generated copy in ../mirror,
 * flow/simulatedStep.ts), pinned by simulatedStep.lockstep.test.ts; the run
 * timeline's line for a held-back step is the phone's.
 */

import { simulatedResultText, type SimulatedKind } from '../mirror/simulatedStep';

export * from '../mirror/simulatedStep';

/** The run timeline's and the result sheet's line for a held-back step: "Simulated: not sent". */
export function simulatedLine(kind: SimulatedKind, t: (key: string, fallback: string, params?: Record<string, string>) => string): string {
    return t('runs.timeline.simulated', 'Simulated: {what}', { what: simulatedResultText(kind, t) });
}
