import { useMemo } from 'react';
import { computeRunFocus } from '../flow/runFocus';
import type { FlowDefinition, RunStepRow } from '../flow/types';
import { useDryRunReplay } from '../flow/useDryRunReplay';
import { useReducedMotion } from '../flow/useReducedMotion';
import { runPhase } from '../runs/runPhase';

export interface LiveRunState {
    steps?: RunStepRow[];
    dryRun?: { id?: string; status?: string } | null;
    dryRunSeq?: unknown;
}

/**
 * The test run as the build tab shows it: whether it is executing right now,
 * the reading of it the chat column shows, and the step-by-step replay on the
 * canvas.
 *
 * The run itself is followed by the run tracker (hooks/automationBuilder/
 * useFollowedRun.ts): it polls the run's status and rows by id while it runs
 * (750 ms), reads a paused run's status slowly (10 s) and settles the stub on a
 * pause or an end. That loop runs whichever tab is shown, so this hook does not
 * poll; it reads `state.dryRun` through runPhase. A paused run is not in
 * flight: ▶ Execute works again while it waits on a form or a decision.
 */
export default function useLiveRun({ state, flatDef }: {
    state: LiveRunState;
    flatDef: FlowDefinition | null;
}) {
    const liveRunInFlight = !!state.dryRun && runPhase(state.dryRun).phase === 'running';
    // The same reading of the live run the canvas banner shows (DiagramPane
    // computes its own from the same inputs), handed to the chat column so
    // the activity list can show the test as its live row instead of leaving
    // the spinner on the call before it for as long as the run takes.
    const liveRunFocus = useMemo(
        () => (liveRunInFlight ? computeRunFocus({ runSteps: state.steps, runInFlight: true, definition: flatDef ?? undefined }) : null),
        [liveRunInFlight, state.steps, flatDef],
    );

    // The test run replayed step by step (flow/useDryRunReplay.js): the rows
    // land at once on `state.steps`, the canvas reveals them one per 650 ms
    // and centres on the card being revealed. Only the canvas is on the
    // projector — the run panels keep the real rows. `state.dryRun` is never
    // touched, so a replay is never mistaken for a run in flight.
    const reducedMotion = useReducedMotion();
    const { visibleSteps: replaySteps, currentStepId: replayStepId } = useDryRunReplay({
        steps: state.steps, seq: typeof state.dryRunSeq === 'number' ? state.dryRunSeq : undefined,
        runId: state.dryRun?.id, enabled: !liveRunInFlight, reducedMotion, definition: flatDef,
    });

    return { liveRunInFlight, liveRunFocus, replaySteps: replaySteps ?? [], replayStepId: replayStepId ?? null };
}
