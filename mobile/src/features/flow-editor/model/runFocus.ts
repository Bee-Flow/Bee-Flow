/**
 * "Where the run is": the line over the flow while a test run goes and after
 * it stopped. The web builder's own rules (generated copy in
 * ../bindings/mirror, flow/runFocus.ts), pinned by run.lockstep.test.ts: the
 * line may only talk about steps that are on the flow NOW. This file only
 * types the phone's rows and definition against it.
 */

import { computeRunFocus as computeWebRunFocus, type RunFocus } from '../bindings/mirror/flow/runFocus';

export { formatElapsed } from '../bindings/mirror/flow/runFocus';
export type { RunFocus };

export interface FocusRow {
    stepId?: string | null;
    status?: string | null;
    startedAt?: string | null;
}

type WebParams = NonNullable<Parameters<typeof computeWebRunFocus>[0]>;

export function computeRunFocus(params: {
    runSteps?: readonly FocusRow[] | null;
    runInFlight?: boolean;
    definition?: object | null;
    /** The run these rows belong to is a dry run that has finished (runPhase: isDry and done). */
    dryFinished?: boolean;
    phase?: WebParams['phase'];
} = {}): RunFocus | null {
    return computeWebRunFocus({
        runSteps: (params.runSteps ?? undefined) as WebParams['runSteps'],
        runInFlight: params.runInFlight,
        definition: (params.definition ?? undefined) as WebParams['definition'],
        dryFinished: params.dryFinished,
        phase: params.phase,
    });
}
